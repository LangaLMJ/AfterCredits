import { emitLogChange } from "./log-events";
import { supabase } from "./supabase";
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
}

export type ProfileUpdate = Partial<
  Pick<Profile, "username" | "formats" | "country" | "avatarUrl" | "avatarColor" | "neverShow">
>;

export const ALL_FORMATS: TitleKind[] = ["movie", "series", "anime"];

interface ProfileRow {
  username: string;
  formats: string[];
  country: string | null;
  onboarded: boolean;
  avatar_url: string | null;
  avatar_color: string;
  never_show: string[];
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
    .select("username, formats, country, onboarded, avatar_url, avatar_color, never_show")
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
  };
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
  const { error } = await supabase.from("profiles").update(row).eq("id", userId);
  if (error) throw error;
}

/** Saves onboarding choices and picks (as log entries with source "onboarding"). */
export async function completeOnboarding(
  formats: TitleKind[],
  country: string,
  picks: Map<string, OnboardingOpinion>,
): Promise<void> {
  const userId = await currentUserId();

  if (picks.size > 0) {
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
