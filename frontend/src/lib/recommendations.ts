import { currentUserId } from "./db";
import { getRecommendations, type Recommendation } from "./api";
import type { TitleKind } from "../mock/titles";
import { supabase } from "./supabase";

export type { Recommendation };

export type Feedback = "more_like_this" | "less_like_this" | "not_interested";

export type ImpressionOutcome =
  | "clicked"
  | "logged"
  | "watchlisted"
  | "trailer"
  | "loved"
  | "liked"
  | "neutral"
  | "disliked"
  | "dismissed";

/** A later, stronger outcome replaces a weaker one (a click, then a log, then an opinion). */
export const OUTCOME_STRENGTH: Record<ImpressionOutcome, number> = {
  clicked: 1,
  watchlisted: 2,
  trailer: 2,
  logged: 3,
  loved: 4,
  liked: 4,
  neutral: 4,
  disliked: 4,
  dismissed: 4,
};

export interface Impression {
  id: number;
  titleId: string;
  shownAt: string;
  outcome: ImpressionOutcome | null;
}

/** Fetches recommendations from our backend, signed in as the current user.
 * No format = the balanced mix across the user's formats. */
/** `exclude`: titles to leave out, such as the sets shown before "Show me different picks". */
export async function fetchRecommendations(
  limit = 12,
  format: TitleKind | null = null,
  signal?: AbortSignal,
  exclude: string[] = [],
  availableOnly = false,
) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You're signed out. Sign in again to see recommendations.");
  return getRecommendations(token, limit, format, signal, exclude, availableOnly);
}

/** "More like this", "Less like this" and "Not interested" are saved to the log as
 * feedback rows; they never change the title's status or opinion. Returns the row's id, for Undo. */
export async function saveFeedback(titleId: string, feedback: Feedback): Promise<number> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("watch_log")
    .insert({
      user_id: userId,
      title_id: titleId,
      status: null,
      opinion: null,
      source: "feedback",
      feedback,
    })
    .select("id")
    .single<{ id: number }>();
  if (error) throw error;
  return data.id;
}

/** Used by Undo. */
export async function deleteFeedback(id: number): Promise<void> {
  const { error } = await supabase.from("watch_log").delete().eq("id", id).eq("source", "feedback");
  if (error) throw error;
}

/** Records that these recommendations were shown. */
export async function logImpressions(
  items: { titleId: string; titleKind: TitleKind; position: number; reasonText: string; isExploration: boolean }[],
  engineVersion: string,
): Promise<Impression[]> {
  if (items.length === 0) return [];
  const { data, error } = await supabase
    .from("impressions")
    .insert(
      items.map((i) => ({
        title_id: i.titleId,
        title_kind: i.titleKind,
        position: i.position,
        reason_text: i.reasonText || null,
        is_exploration: i.isExploration,
        engine_version: engineVersion,
      })),
    )
    .select("id, title_id, shown_at")
    .returns<{ id: number; title_id: string; shown_at: string }[]>();
  if (error) throw error;
  return data.map((r) => ({ id: r.id, titleId: r.title_id, shownAt: r.shown_at, outcome: null }));
}

/** These were refreshed away without being touched. Two such skips hide a title for a week. */
export async function markImpressionsSkipped(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase.from("impressions").update({ skipped_at: new Date().toISOString() }).in("id", ids);
  if (error) throw error;
}

/** null clears the outcome (Undo). */
export async function setImpressionOutcome(id: number, outcome: ImpressionOutcome | null): Promise<void> {
  const { error } = await supabase
    .from("impressions")
    .update({ outcome, outcome_at: outcome && new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}
