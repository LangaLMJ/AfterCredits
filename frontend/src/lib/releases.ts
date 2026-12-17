import { isTmdbId, refreshSeries } from "./api";
import { accessToken, formatAirDate } from "./series";
import { supabase } from "./supabase";

export interface Release {
  /** YYYY-MM-DD. When only the year is known: 31 December. null = no date. */
  date: string | null;
  precision: "day" | "year" | "none";
}

/** Cached release dates of one title, for every country. */
export interface ReleaseRow {
  title_id: string;
  release_date: string | null;
  /** null = not looked up yet. */
  release_date_precision: Release["precision"] | null;
  /** Movies: country code → date. */
  release_dates: Record<string, string> | null;
}

const JUST_RELEASED_DAYS = 7;
/** From this far ahead, "Out Fri 18 Feb" needs a year to be clear. */
const SHOW_YEAR_DAYS = 330;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The user's own date, as YYYY-MM-DD. */
export function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whole days from one YYYY-MM-DD date to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** Reads cached release dates (no TMDB calls). Titles not looked up yet are left out. */
export async function readReleases(ids: string[]): Promise<Map<string, ReleaseRow>> {
  const wanted = ids.filter(isTmdbId);
  if (wanted.length === 0) return new Map();
  const { data, error } = await supabase
    .from("titles")
    .select("title_id, release_date, release_date_precision, release_dates")
    .in("title_id", wanted)
    .returns<ReleaseRow[]>();
  if (error) throw error;
  return new Map(data.filter((r) => r.release_date_precision).map((r) => [r.title_id, r]));
}

/** Looks up titles that aren't cached yet, such as one just added to the watchlist. */
export async function fetchReleases(ids: string[]): Promise<Map<string, ReleaseRow>> {
  const wanted = ids.filter(isTmdbId);
  if (wanted.length === 0) return new Map();
  await refreshSeries(await accessToken(), { titleIds: wanted });
  return readReleases(wanted);
}

/** The date in the user's country, or the main one (same rule as release_day in series.py). */
export function releaseFor(row: ReleaseRow, country: string): Release {
  const local = row.release_dates?.[country];
  if (local) return { date: local, precision: "day" };
  return { date: row.release_date, precision: row.release_date_precision ?? "none" };
}

export function isReleased({ date, precision }: Release, today: string): boolean {
  if (!date) return false;
  // Only the year is known: out for sure once that year is over.
  return precision === "year" ? date.slice(0, 4) < today.slice(0, 4) : date <= today;
}

export function isJustReleased(release: Release, today: string): boolean {
  if (release.precision !== "day" || !release.date || !isReleased(release, today)) return false;
  return daysBetween(release.date, today) <= JUST_RELEASED_DAYS;
}

/** Coming out on a known day, at most `days` from now. */
export function isWithinDays({ date, precision }: Release, today: string, days: number): boolean {
  return precision === "day" && date !== null && date > today && daysBetween(today, date) <= days;
}

/** "Out Fri 18 Dec", "Coming 2027" or "Date TBA". */
export function upcomingLabel({ date, precision }: Release, today: string): string {
  if (!date || precision === "none") return "Date TBA";
  const year = date.slice(0, 4);
  if (precision === "year") return `Coming ${year}`;
  return `Out ${formatAirDate(date)}${daysBetween(today, date) >= SHOW_YEAR_DAYS ? ` ${year}` : ""}`;
}

/** Soonest first; no date goes last. */
export function bySoonest(a: Release, b: Release): number {
  if (!a.date || !b.date) return Number(!a.date) - Number(!b.date);
  return a.date.localeCompare(b.date);
}
