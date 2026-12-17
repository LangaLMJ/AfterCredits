import { emitLogChange } from "./log-events";
import { supabase } from "./supabase";
import type { NotificationPrefs } from "./notifications";
import type { OnboardingOpinion, TitleKind } from "../mock/titles";

export interface Profile {
  /** Shown as the display name. */
  username: string;
  formats: TitleKind[];
  country: string;
  onboarded: boolean;
  avatarUrl: string | null;
  avatarColor: string;
  /** Genres the user never wants to see. */
  neverShow: string[];
  /** Recommendations only learn from what happened since then. null = never reset. */
  tasteResetAt: string | null;
  notificationPrefs: NotificationPrefs;
  /** Streaming services they have: TMDB watch provider ids. */
  services: number[];
}

export type ProfileUpdate = Partial<
  Pick<Profile, "username" | "formats" | "country" | "avatarUrl" | "avatarColor" | "neverShow" | "notificationPrefs" | "services">
>;

/** Fewest titles to pick during onboarding, or after a taste reset. */
export const MIN_PICKS = 5;

export const ALL_FORMATS: TitleKind[] = ["movie", "series", "anime"];

interface ProfileRow {
  username: string;
  formats: string[];
  country: string | null;
  onboarded: boolean;
  avatar_url: string | null;
  avatar_color: string;
  never_show: string[];
  taste_reset_at: string | null;
  notification_prefs: Partial<NotificationPrefs> | null;
  services: number[] | null;
}

export async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error("You're not signed in.");
  return id;
}

export async function getProfile(): Promise<Profile> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("profiles")
    .select("username, formats, country, onboarded, avatar_url, avatar_color, never_show, taste_reset_at, notification_prefs, services")
    .eq("id", userId)
    .single<ProfileRow>();
  if (error) throw error;
  return {
    username: data.username,
    // Keep a stable order (movie, series, anime) and ignore anything unexpected.
    formats: ALL_FORMATS.filter((f) => data.formats.includes(f)),
    country: data.country ?? "",
    onboarded: data.onboarded,
    avatarUrl: data.avatar_url,
    avatarColor: data.avatar_color,
    neverShow: data.never_show ?? [],
    tasteResetAt: data.taste_reset_at,
    // A missing type counts as on, as in the backend.
    notificationPrefs: {
      new_episode: true,
      new_season: true,
      watchlist_release: true,
      now_on_service: true,
      ...data.notification_prefs,
    },
    services: data.services ?? [],
  };
}

/** "now" resets learned taste; an earlier value (or null) undoes that. Returns what was saved.
 * "now" is filled in by Postgres, so a wrong clock on this device can't hide new log entries. */
export async function saveTasteReset(at: string | null): Promise<string | null> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("profiles")
    .update({ taste_reset_at: at })
    .eq("id", userId)
    .select("taste_reset_at")
    .single<{ taste_reset_at: string | null }>();
  if (error) throw error;
  return data.taste_reset_at;
}

export async function updateProfile(update: ProfileUpdate): Promise<void> {
  const userId = await currentUserId();
  const row: Record<string, unknown> = {};
  if (update.username !== undefined) row.username = update.username;
  if (update.formats !== undefined) row.formats = update.formats;
  if (update.country !== undefined) row.country = update.country || null;
  if (update.avatarUrl !== undefined) row.avatar_url = update.avatarUrl;
  if (update.avatarColor !== undefined) row.avatar_color = update.avatarColor;
  if (update.neverShow !== undefined) row.never_show = update.neverShow;
  if (update.notificationPrefs !== undefined) row.notification_prefs = update.notificationPrefs;
  if (update.services !== undefined) row.services = update.services;
  const { error } = await supabase.from("profiles").update(row).eq("id", userId);
  if (error) throw error;
}

/** Saves picks as log entries with source "onboarding". */
export async function saveOnboardingPicks(picks: Map<string, OnboardingOpinion>): Promise<void> {
  if (picks.size === 0) return;
  const userId = await currentUserId();
  const rows = [...picks].map(([titleId, opinion]) => ({
    user_id: userId,
    title_id: titleId,
    status: null, // onboarding says what they thought, not whether they finished it
    opinion,
    source: "onboarding" as const,
  }));
  const { error } = await supabase.from("watch_log").insert(rows);
  if (error) throw error;
  emitLogChange({ type: "changed" });
}

/** Saves onboarding choices and picks. */
export async function completeOnboarding(
  formats: TitleKind[],
  country: string,
  picks: Map<string, OnboardingOpinion>,
): Promise<void> {
  await saveOnboardingPicks(picks);
  const userId = await currentUserId();
  const { error } = await supabase
    .from("profiles")
    .update({ formats, country, onboarded: true })
    .eq("id", userId);
  if (error) throw error;
}

/** Turns Supabase/network errors into something readable. */
export function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") return err.message;
  return "Something went wrong. Please try again.";
}
