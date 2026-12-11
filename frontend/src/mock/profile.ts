import { MOCK_TITLES, MOCK_WATCH_LOG, type Opinion, type TitleKind, type WatchEntry } from "./titles";

export interface Profile {
  formats: TitleKind[];
  country: string;
  onboarded: boolean;
}

export const ALL_FORMATS: TitleKind[] = ["movie", "series", "anime"];

const PROFILE_KEY = "aftercredits.profile";
const PICKS_KEY = "aftercredits.onboardingPicks";

const DEFAULT_PROFILE: Profile = { formats: ALL_FORMATS, country: "", onboarded: false };

interface StoredPick {
  titleId: string;
  opinion: Opinion;
  source: "onboarding";
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

// Mock persistence uses localStorage so it survives a refresh.

// TODO (Supabase): read the signed-in user's row from the profiles table.
export function getProfile(): Profile {
  return { ...DEFAULT_PROFILE, ...read<Partial<Profile>>(PROFILE_KEY, {}) };
}

// TODO (Supabase): upsert into the profiles table.
export function saveProfile(update: Partial<Profile>): void {
  localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...getProfile(), ...update }));
}

/** A newly registered user: clears any saved profile and picks so onboarding starts fresh. */
export function startNewAccount(): void {
  // TODO (Supabase): create the auth user and an empty profile row (onboarded = false).
  localStorage.removeItem(PROFILE_KEY);
  localStorage.removeItem(PICKS_KEY);
}

/** Saves onboarding picks as log entries and marks the user as onboarded. */
export function completeOnboarding(formats: TitleKind[], country: string, picks: Map<string, Opinion>): void {
  // TODO (Supabase): insert picks into the watch log table (source = 'onboarding') and update the profile.
  const stored: StoredPick[] = [...picks].map(([titleId, opinion]) => ({ titleId, opinion, source: "onboarding" }));
  localStorage.setItem(PICKS_KEY, JSON.stringify(stored));
  saveProfile({ formats, country, onboarded: true });
}

/** The user's watch log: the sample history plus anything picked during onboarding. */
export function getWatchLog(): WatchEntry[] {
  // TODO (Supabase): select the user's watch log entries.
  const picks = read<StoredPick[]>(PICKS_KEY, []);
  const pickedIds = new Set(picks.map((p) => p.titleId));
  const fromOnboarding = picks.flatMap((p): WatchEntry[] => {
    const title = MOCK_TITLES.find((t) => t.id === p.titleId);
    return title ? [{ title, status: "finished", opinion: p.opinion, source: p.source }] : [];
  });
  return [...MOCK_WATCH_LOG.filter((e) => !pickedIds.has(e.title.id)), ...fromOnboarding];
}
