import { getTitle, isTmdbId } from "./api";
import { currentUserId } from "./db";
import { formatAirDate } from "./series";
import { supabase } from "./supabase";
import type { Title } from "../mock/titles";

export type NotificationType = "new_episode" | "new_season" | "watchlist_release" | "now_on_service";
export type NotificationPrefs = Record<NotificationType, boolean>;

export interface Notification {
  id: number;
  type: NotificationType;
  titleId: string;
  seasonNumber: number | null;
  /** For new_season: null = "starts {date}", 1 = it's out. */
  episodeNumber: number | null;
  /** How many episodes are new (new_episode). */
  episodeCount: number;
  /** For now_on_service: the streaming service (TMDB provider id). */
  providerId: number | null;
  /** YYYY-MM-DD */
  eventDate: string | null;
  createdAt: string;
  readAt: string | null;
}

interface NotificationRow {
  id: number;
  type: NotificationType;
  title_id: string;
  season_number: number | null;
  episode_number: number | null;
  episode_count: number;
  provider_id: number | null;
  event_date: string | null;
  created_at: string;
  read_at: string | null;
}

export const PAGE_SIZE = 20;
/** Read notifications are deleted after this long. The backend doesn't notify about events
 * older than this (MAX_EVENT_AGE), so deleted ones can't come back: keep the two the same. */
const KEEP_READ_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const COLUMNS =
  "id, type, title_id, season_number, episode_number, episode_count, provider_id, event_date, created_at, read_at";

function fromRow(row: NotificationRow): Notification {
  return {
    id: row.id,
    type: row.type,
    titleId: row.title_id,
    seasonNumber: row.season_number,
    episodeNumber: row.episode_number,
    episodeCount: row.episode_count,
    providerId: row.provider_id,
    eventDate: row.event_date,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/** One page, newest first, starting after `after` (the last one already shown). */
export async function getNotifications(after?: Notification): Promise<{ items: Notification[]; hasMore: boolean }> {
  const userId = await currentUserId();
  let query = supabase.from("notifications").select(COLUMNS).eq("user_id", userId);
  if (after) {
    // Several can share a created_at (they're added together), so the id breaks ties.
    query = query.or(`created_at.lt."${after.createdAt}",and(created_at.eq."${after.createdAt}",id.lt.${after.id})`);
  }
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(PAGE_SIZE + 1) // one extra tells us whether there are more
    .returns<NotificationRow[]>();
  if (error) throw error;
  return { items: data.slice(0, PAGE_SIZE).map(fromRow), hasMore: data.length > PAGE_SIZE };
}

export async function countUnread(): Promise<number> {
  const userId = await currentUserId();
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);
  if (error) throw error;
  return count ?? 0;
}

/** Marks one notification as read, or all of them. */
export async function markRead(id?: number): Promise<void> {
  const userId = await currentUserId();
  let query = supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);
  if (id !== undefined) query = query.eq("id", id);
  const { error } = await query;
  if (error) throw error;
}

export async function deleteOldRead(): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("notifications")
    .delete()
    .eq("user_id", userId)
    .not("read_at", "is", null)
    .lt("created_at", new Date(Date.now() - KEEP_READ_DAYS * DAY_MS).toISOString());
  if (error) throw error;
}

/** Like resolveTitles, but one title that fails to load doesn't fail the rest. */
export async function loadTitles(ids: string[]): Promise<Map<string, Title>> {
  const found = await Promise.all(
    [...new Set(ids)].filter(isTmdbId).map((id) =>
      getTitle(id).catch((err) => {
        console.warn("Couldn't load title", id, err);
        return null;
      }),
    ),
  );
  return new Map(found.flatMap((title) => (title ? [[title.id, title] as const] : [])));
}

/** What happened, shown under the title's name: "3 new episodes", "Season 2 starts Fri 25 Dec".
 * `providerName`: the service, for now_on_service. */
export function notificationMessage(n: Notification, providerName?: string): string {
  switch (n.type) {
    case "new_episode":
      return n.episodeCount > 1 ? `${n.episodeCount} new episodes` : `New episode: S${n.seasonNumber} E${n.episodeNumber}`;
    case "new_season":
      if (n.episodeNumber !== null) return `Season ${n.seasonNumber} is out`;
      return `Season ${n.seasonNumber} starts ${n.eventDate ? formatAirDate(n.eventDate) : "soon"}`;
    case "watchlist_release":
      return `${n.titleId.startsWith("movie-") ? "Released" : "Premiered"} · On your watchlist`;
    case "now_on_service":
      return `Now on ${providerName ?? "one of your services"} · On your watchlist`;
  }
}

/** "Just now", "5m ago", "2h ago", "3d ago", then the date. */
export function timeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
