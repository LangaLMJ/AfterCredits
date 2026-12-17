import { isTmdbId, refreshSeries } from "./api";
import type { LogEntry, ProgressBucket } from "./log";
import { supabase } from "./supabase";

export interface Season {
  seasonNumber: number;
  episodeCount: number;
}

export type SeriesStatus = "returning" | "ended" | "canceled" | "in_production";

/** Series info cached in the shared `titles` table (refreshed from TMDB by the backend). */
export interface SeriesInfo {
  titleId: string;
  isAiring: boolean | null;
  seriesStatus: SeriesStatus | null;
  numberOfSeasons: number | null;
  numberOfEpisodes: number | null;
  lastAiredSeason: number | null;
  lastAiredEpisode: number | null;
  lastAiredDate: string | null;
  nextEpisodeSeason: number | null;
  nextEpisodeNumber: number | null;
  /** YYYY-MM-DD */
  nextEpisodeDate: string | null;
  seasons: Season[];
  refreshedAt: string | null;
}

interface TitlesRow {
  title_id: string;
  is_airing: boolean | null;
  series_status: SeriesStatus | null;
  number_of_seasons: number | null;
  number_of_episodes: number | null;
  last_aired_season: number | null;
  last_aired_episode: number | null;
  last_aired_date: string | null;
  next_episode_season: number | null;
  next_episode_number: number | null;
  next_episode_date: string | null;
  next_episode_air_date: string | null;
  seasons: { season_number: number; episode_count: number }[] | null;
  tmdb_refreshed_at: string | null;
}

const SERIES_COLUMNS =
  "title_id, is_airing, series_status, number_of_seasons, number_of_episodes, last_aired_season, last_aired_episode, last_aired_date, next_episode_season, next_episode_number, next_episode_date, next_episode_air_date, seasons, tmdb_refreshed_at";

/** Refresh cached info when it's older than this (the backend uses the same rule). */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

function fromRow(row: TitlesRow): SeriesInfo {
  return {
    titleId: row.title_id,
    isAiring: row.is_airing,
    seriesStatus: row.series_status,
    numberOfSeasons: row.number_of_seasons,
    numberOfEpisodes: row.number_of_episodes,
    lastAiredSeason: row.last_aired_season,
    lastAiredEpisode: row.last_aired_episode,
    lastAiredDate: row.last_aired_date,
    nextEpisodeSeason: row.next_episode_season,
    nextEpisodeNumber: row.next_episode_number,
    nextEpisodeDate: row.next_episode_date ?? row.next_episode_air_date,
    seasons: (row.seasons ?? []).map((s) => ({ seasonNumber: s.season_number, episodeCount: s.episode_count })),
    refreshedAt: row.tmdb_refreshed_at,
  };
}

function seriesIds(titleIds: string[]): string[] {
  return [...new Set(titleIds.filter((id) => isTmdbId(id) && id.startsWith("tv-")))];
}

async function accessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You're signed out.");
  return token;
}

/** Reads cached series info (no TMDB calls). */
export async function readSeriesInfo(titleIds: string[]): Promise<Map<string, SeriesInfo>> {
  const ids = seriesIds(titleIds);
  const map = new Map<string, SeriesInfo>();
  if (ids.length === 0) return map;
  const { data, error } = await supabase.from("titles").select(SERIES_COLUMNS).in("title_id", ids).returns<TitlesRow[]>();
  if (error) throw error;
  for (const row of data) map.set(row.title_id, fromRow(row));
  return map;
}

/** Refreshes the series the user is watching and their watchlist (data older than 12 hours),
 * and creates new notifications. Says whether any series data changed. */
export async function refreshFollowed(): Promise<{ seriesChanged: boolean; notifications: number }> {
  const { refreshed, notifications } = await refreshSeries(await accessToken());
  return { seriesChanged: seriesIds(refreshed).length > 0, notifications };
}

/** Fresh TMDB data for one series (the log panel calls this when it opens). */
export async function refreshSeriesInfo(titleId: string): Promise<SeriesInfo | null> {
  const [id] = seriesIds([titleId]);
  if (!id) return null;
  await refreshSeries(await accessToken(), { titleIds: [id], force: true });
  return (await readSeriesInfo([id])).get(id) ?? null;
}

/** Cached info for several series, refreshing any that are missing or stale first. */
export async function loadSeriesInfo(titleIds: string[]): Promise<Map<string, SeriesInfo>> {
  const ids = seriesIds(titleIds);
  let map = await readSeriesInfo(ids);
  const now = Date.now();
  const stale = ids.filter((id) => {
    const at = map.get(id)?.refreshedAt;
    return !at || now - new Date(at).getTime() > MAX_AGE_MS;
  });
  if (stale.length > 0) {
    try {
      const { refreshed } = await refreshSeries(await accessToken(), { titleIds: stale });
      if (refreshed.length > 0) map = await readSeriesInfo(ids);
    } catch (err) {
      console.warn("Couldn't refresh series info", err); // cached data is still useful
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Progress helpers
// ---------------------------------------------------------------------------

export const BUCKET_LABEL: Record<ProgressBucket, string> = {
  just_started: "Just started",
  partway: "Partway",
  nearly_done: "Nearly done",
  caught_up: "Caught up",
};

const BUCKET_FRACTION: Record<ProgressBucket, number> = {
  just_started: 0.1,
  partway: 0.5,
  nearly_done: 0.85,
  caught_up: 1,
};

export interface EpisodeRef {
  season: number;
  episode: number;
}

function episodeCount(info: SeriesInfo | undefined, season: number): number | null {
  return info?.seasons.find((s) => s.seasonNumber === season)?.episodeCount ?? null;
}

function compare(a: EpisodeRef, b: EpisodeRef): number {
  return a.season - b.season || a.episode - b.episode;
}

function lastAired(info: SeriesInfo | undefined): EpisodeRef | null {
  return info?.lastAiredSeason != null && info.lastAiredEpisode != null
    ? { season: info.lastAiredSeason, episode: info.lastAiredEpisode }
    : null;
}

export function exactEpisode(entry: LogEntry): EpisodeRef | null {
  return entry.seasonNumber != null && entry.episodeNumber != null
    ? { season: entry.seasonNumber, episode: entry.episodeNumber }
    : null;
}

/** "S2 · E5 of 10", or the bucket label when there's no exact episode. */
export function progressLabel(entry: LogEntry, info: SeriesInfo | undefined): string {
  const exact = exactEpisode(entry);
  if (exact) {
    const count = episodeCount(info, exact.season);
    return `S${exact.season} · E${exact.episode}${count ? ` of ${count}` : ""}`;
  }
  return entry.progressBucket ? BUCKET_LABEL[entry.progressBucket] : "In progress";
}

/** 0–1 through the whole series (aired episodes only for exact progress). */
export function progressFraction(entry: LogEntry, info: SeriesInfo | undefined): number {
  const exact = exactEpisode(entry);
  if (exact && info?.seasons.length) {
    const before = info.seasons
      .filter((s) => s.seasonNumber < exact.season)
      .reduce((sum, s) => sum + s.episodeCount, 0);
    const total = info.seasons.reduce((sum, s) => sum + s.episodeCount, 0);
    return total ? Math.min((before + exact.episode) / total, 1) : 0;
  }
  return entry.progressBucket ? BUCKET_FRACTION[entry.progressBucket] : 0.05;
}

/** True when this exact episode is the newest one that has aired (for airing shows). */
export function isCaughtUpAt(ep: EpisodeRef, info: SeriesInfo | undefined): boolean {
  const last = lastAired(info);
  return Boolean(info?.isAiring && last && compare(ep, last) >= 0);
}

/**
 * The episode after `ep`, rolling over to the next season.
 * Returns null when there's nothing after it (end of the series, or not aired yet).
 */
export function nextEpisode(ep: EpisodeRef, info: SeriesInfo | undefined): EpisodeRef | null {
  if (!info?.seasons.length) return { season: ep.season, episode: ep.episode + 1 };
  const count = episodeCount(info, ep.season);
  let next: EpisodeRef | null = null;
  if (count && ep.episode < count) {
    next = { season: ep.season, episode: ep.episode + 1 };
  } else {
    const following = info.seasons.filter((s) => s.seasonNumber > ep.season).sort((a, b) => a.seasonNumber - b.seasonNumber)[0];
    if (following) next = { season: following.seasonNumber, episode: 1 };
  }
  // Don't go past the newest aired episode on a show that's still airing.
  const last = lastAired(info);
  if (next && info.isAiring && last && compare(next, last) > 0) return null;
  return next;
}

export function lastAiredEpisode(info: SeriesInfo | undefined): EpisodeRef | null {
  return lastAired(info);
}

/** Where the user is: their exact episode, or where "caught up" was when they said so. */
export function userPosition(entry: LogEntry): EpisodeRef | null {
  return (
    exactEpisode(entry) ??
    (entry.caughtUpSeason != null && entry.caughtUpEpisode != null
      ? { season: entry.caughtUpSeason, episode: entry.caughtUpEpisode }
      : null)
  );
}

/** Caught up = the user's position is at or past the last aired episode. */
export function isCaughtUp(entry: LogEntry, info: SeriesInfo | undefined): boolean {
  const pos = userPosition(entry);
  const last = lastAired(info);
  if (pos && last) return compare(pos, last) >= 0;
  // Older "Caught up" entries saved without a position: trust what they said.
  return !pos && entry.progressBucket === "caught_up";
}

/**
 * Caught up, but the season they're in isn't over: more episodes of it are still to
 * air (e.g. E10 of 12 on a weekly show). These stay in Continue watching; a show
 * waiting for a whole new season doesn't.
 */
export function seasonStillAiring(entry: LogEntry, info: SeriesInfo | undefined): boolean {
  const pos = userPosition(entry);
  const last = lastAired(info);
  if (!info || !last) return false;
  const season = pos?.season ?? last.season;
  if (info.nextEpisodeSeason != null) return info.nextEpisodeSeason === season;
  const count = episodeCount(info, season);
  return Boolean(info.isAiring && last.season === season && count && last.episode < count);
}

/** "E11 airs Fri 19 Dec" for the next episode of the current season, when known. */
export function nextAirLabel(info: SeriesInfo | undefined): string | null {
  if (!info?.nextEpisodeNumber) return null;
  const date = info.nextEpisodeDate ? ` airs ${formatAirDate(info.nextEpisodeDate)}` : " is next";
  return `E${info.nextEpisodeNumber}${date}`;
}

/**
 * The user was caught up when they logged this, and something newer has aired since:
 * "season" if the season number went up, otherwise "episode". Null otherwise.
 */
export function newSinceCaughtUp(entry: LogEntry, info: SeriesInfo | undefined): "episode" | "season" | null {
  if (entry.caughtUpSeason == null || entry.caughtUpEpisode == null) return null;
  const caught = { season: entry.caughtUpSeason, episode: entry.caughtUpEpisode };
  const pos = userPosition(entry) ?? caught;
  const last = lastAired(info);
  if (!last || compare(last, pos) <= 0) return null;
  return last.season > pos.season ? "season" : "episode";
}

/** "Fri 19 Dec" for a YYYY-MM-DD date. */
export function formatAirDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** A series that hasn't premiered yet but has a date for its first episode. */
export function airingSoonDate(info: SeriesInfo | undefined): string | null {
  return info && info.lastAiredSeason == null && info.nextEpisodeDate ? info.nextEpisodeDate : null;
}
