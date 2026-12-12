import { getTitle, isTmdbId } from "./api";
import { supabase } from "./supabase";
import {
  MOCK_TITLES,
  type LogSource,
  type Opinion,
  type TitleKind,
  type WatchEntry,
  type WatchStatus,
} from "../mock/titles";

export interface Profile {
  username: string;
  formats: TitleKind[];
  country: string;
  onboarded: boolean;
}

export const ALL_FORMATS: TitleKind[] = ["movie", "series", "anime"];

interface ProfileRow {
  username: string;
  formats: string[];
  country: string | null;
  onboarded: boolean;
}

interface WatchLogRow {
  title_id: string;
  status: WatchStatus;
  rating: number | null;
  opinion: Opinion | null;
  source: LogSource;
  progress_watched: number | null;
  progress_total: number | null;
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error("You're not signed in.");
  return id;
}

export async function getProfile(): Promise<Profile> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("profiles")
    .select("username, formats, country, onboarded")
    .eq("id", userId)
    .single<ProfileRow>();
  if (error) throw error;
  return {
    username: data.username,
    // Keep a stable order (movie, series, anime) and ignore anything unexpected.
    formats: ALL_FORMATS.filter((f) => data.formats.includes(f)),
    country: data.country ?? "",
    onboarded: data.onboarded,
  };
}

/** Saves onboarding choices and picks (as log entries with source "onboarding"). */
export async function completeOnboarding(
  formats: TitleKind[],
  country: string,
  picks: Map<string, Opinion>,
): Promise<void> {
  const userId = await currentUserId();

  if (picks.size > 0) {
    const rows = [...picks].map(([titleId, opinion]) => ({
      user_id: userId,
      title_id: titleId,
      status: "finished" as const,
      opinion,
      source: "onboarding" as const,
    }));
    const { error } = await supabase.from("watch_log").upsert(rows, { onConflict: "user_id,title_id" });
    if (error) throw error;
  }

  const { error } = await supabase
    .from("profiles")
    .update({ formats, country, onboarded: true })
    .eq("id", userId);
  if (error) throw error;
}

export async function getWatchLog(): Promise<WatchEntry[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("watch_log")
    .select("title_id, status, rating, opinion, source, progress_watched, progress_total")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .returns<WatchLogRow[]>();
  if (error) throw error;

  // TMDB titles ("movie-123", "tv-456") are looked up through our backend; older ids use the mock catalogue.
  const titles = await Promise.all(
    data.map((row) =>
      isTmdbId(row.title_id) ? getTitle(row.title_id) : MOCK_TITLES.find((t) => t.id === row.title_id),
    ),
  );

  return data.flatMap((row, i): WatchEntry[] => {
    const title = titles[i];
    if (!title) return [];
    return [
      {
        title,
        status: row.status,
        rating: row.rating ?? undefined,
        opinion: row.opinion ?? undefined,
        source: row.source,
        progress:
          row.progress_watched != null && row.progress_total != null
            ? { watched: row.progress_watched, total: row.progress_total }
            : undefined,
      },
    ];
  });
}

export async function setRating(titleId: string, rating: number | undefined): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("watch_log")
    .update({ rating: rating ?? null })
    .eq("user_id", userId)
    .eq("title_id", titleId);
  if (error) throw error;
}

/** Turns Supabase/network errors into something readable. */
export function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") return err.message;
  return "Something went wrong. Please try again.";
}
