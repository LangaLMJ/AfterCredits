import { currentUserId } from "./db";
import { emitLogChange } from "./log-events";
import { resolveTitles } from "./titles";
import { supabase } from "./supabase";
import type { LogSource, Opinion, Title, WatchStatus } from "../mock/titles";

export type ProgressBucket = "just_started" | "partway" | "nearly_done" | "caught_up";
export type WatchedWhen = "recent" | "this_year" | "years_ago";
export type DropPoint = "early" | "partway" | "late";

/** One row of watch_log. Rows are never overwritten: the latest row per title is the current state. */
export interface LogEntry {
  id: number;
  titleId: string;
  status: WatchStatus | null;
  opinion: Opinion | null;
  source: LogSource;
  seasonNumber: number | null;
  episodeNumber: number | null;
  progressBucket: ProgressBucket | null;
  watchedWhen: WatchedWhen | null;
  isRewatch: boolean;
  dropPoint: DropPoint | null;
  reasons: string[];
  note: string | null;
  /** Where "caught up" was when this was saved (set automatically, see insertLogEntry). */
  caughtUpSeason: number | null;
  caughtUpEpisode: number | null;
  createdAt: string;
}

export type NewLogEntry = Omit<LogEntry, "id" | "createdAt" | "source" | "caughtUpSeason" | "caughtUpEpisode">;

export interface WatchEntry {
  title: Title;
  entry: LogEntry;
}

interface LogRow {
  id: number;
  title_id: string;
  status: WatchStatus | null;
  opinion: Opinion | null;
  source: LogSource;
  season_number: number | null;
  episode_number: number | null;
  progress_bucket: ProgressBucket | null;
  watched_when: WatchedWhen | null;
  is_rewatch: boolean;
  drop_point: DropPoint | null;
  reasons: string[] | null;
  note: string | null;
  caught_up_season: number | null;
  caught_up_episode: number | null;
  created_at: string;
}

const COLUMNS =
  "id, title_id, status, opinion, source, season_number, episode_number, progress_bucket, watched_when, is_rewatch, drop_point, reasons, note, caught_up_season, caught_up_episode, created_at";

function fromRow(row: LogRow): LogEntry {
  return {
    id: row.id,
    titleId: row.title_id,
    status: row.status,
    opinion: row.opinion,
    source: row.source,
    seasonNumber: row.season_number,
    episodeNumber: row.episode_number,
    progressBucket: row.progress_bucket,
    watchedWhen: row.watched_when,
    isRewatch: row.is_rewatch,
    dropPoint: row.drop_point,
    reasons: row.reasons ?? [],
    note: row.note,
    caughtUpSeason: row.caught_up_season,
    caughtUpEpisode: row.caught_up_episode,
    createdAt: row.created_at,
  };
}

/**
 * For a series being watched: the newest aired episode, if the user is caught up with
 * it. That's when they choose "Caught up" without an exact episode, or log an exact
 * episode at or past the newest one. Saved with the entry, so a newer episode airing
 * later shows up as "New episode" / "New season".
 */
async function caughtUpPosition(entry: NewLogEntry): Promise<{ season: number; episode: number } | null> {
  if (entry.status !== "watching" || !entry.titleId.startsWith("tv-")) return null;
  const exact = entry.seasonNumber != null && entry.episodeNumber != null;
  if (!exact && entry.progressBucket !== "caught_up") return null;
  const { data } = await supabase
    .from("titles")
    .select("last_aired_season, last_aired_episode")
    .eq("title_id", entry.titleId)
    .maybeSingle<{ last_aired_season: number | null; last_aired_episode: number | null }>();
  if (data?.last_aired_season == null || data.last_aired_episode == null) return null;
  const last = { season: data.last_aired_season, episode: data.last_aired_episode };
  const { seasonNumber: s, episodeNumber: e } = entry;
  if (s != null && e != null) {
    const atOrPast = s > last.season || (s === last.season && e >= last.episode);
    return atOrPast ? last : null;
  }
  return last;
}

/** Adds a new entry (history is kept; nothing is overwritten). */
export async function insertLogEntry(entry: NewLogEntry): Promise<LogEntry> {
  const userId = await currentUserId();
  const caughtUp = await caughtUpPosition(entry).catch(() => null);
  const { data, error } = await supabase
    .from("watch_log")
    .insert({
      user_id: userId,
      title_id: entry.titleId,
      status: entry.status,
      opinion: entry.opinion,
      source: "log",
      season_number: entry.seasonNumber,
      episode_number: entry.episodeNumber,
      progress_bucket: entry.progressBucket,
      watched_when: entry.watchedWhen,
      is_rewatch: entry.isRewatch,
      drop_point: entry.dropPoint,
      reasons: entry.reasons,
      note: entry.note?.trim() || null,
      caught_up_season: caughtUp?.season ?? null,
      caught_up_episode: caughtUp?.episode ?? null,
    })
    .select(COLUMNS)
    .single<LogRow>();
  if (error) throw error;
  const saved = fromRow(data);
  emitLogChange({ type: "saved", entry: saved });
  return saved;
}

/** Used by Undo. */
export async function deleteLogEntry(id: number): Promise<void> {
  const { error } = await supabase.from("watch_log").delete().eq("id", id);
  if (error) throw error;
  emitLogChange({ type: "changed", deletedId: id });
}

/** The current entry from one title's rows, newest first. Picking an already logged title
 * after a taste reset adds an onboarding row without a status; that mustn't hide that it's
 * finished, or how far they've got. */
function currentEntry(rows: LogRow[]): LogEntry {
  const newest = rows[0];
  const logged = newest.source === "onboarding" ? rows.find((r) => r.status) : undefined;
  return fromRow(logged ? { ...logged, opinion: logged.opinion ?? newest.opinion } : newest);
}

/** How many titles have been logged or picked since `since`. */
export async function countLoggedSince(since: string): Promise<number> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("watch_log")
    .select("title_id")
    .eq("user_id", userId)
    .neq("source", "feedback")
    .gte("created_at", since)
    .returns<{ title_id: string }[]>();
  if (error) throw error;
  return new Set(data.map((r) => r.title_id)).size;
}

/** The latest entry per title (without resolving titles), for badges everywhere. */
export async function getLatestEntries(): Promise<Map<string, LogEntry>> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("watch_log")
    .select(COLUMNS)
    .eq("user_id", userId)
    .neq("source", "feedback")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .returns<LogRow[]>();
  if (error) throw error;
  const byTitle = new Map<string, LogRow[]>();
  for (const row of data) {
    const rows = byTitle.get(row.title_id);
    if (rows) rows.push(row);
    else byTitle.set(row.title_id, [row]);
  }
  return new Map([...byTitle].map(([titleId, rows]) => [titleId, currentEntry(rows)]));
}

export async function getLatestEntry(titleId: string): Promise<LogEntry | null> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("watch_log")
    .select(COLUMNS)
    .eq("user_id", userId)
    .eq("title_id", titleId)
    .neq("source", "feedback")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .returns<LogRow[]>();
  if (error) throw error;
  return data.length > 0 ? currentEntry(data) : null;
}

/** The user's log: the latest entry for each title, newest first. Feedback rows
 * ("More like this" etc.) aren't log entries, so they're left out. */
export async function getWatchLog(): Promise<WatchEntry[]> {
  const latest = await getLatestEntries();
  const titles = await resolveTitles([...latest.keys()]);
  return [...latest.values()].flatMap((entry) => {
    const title = titles.get(entry.titleId);
    return title ? [{ title, entry }] : [];
  });
}
