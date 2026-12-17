import type { TitleKind } from "../mock/titles";

/** An example search, and the format it's about (null = any). */
type Example = [text: string, format: TitleKind | null];

const EXAMPLES: Example[] = [
  ["scary movies", "movie"],
  ["80s action comedies", null],
  ["movies with Brad Pitt", "movie"],
  ["Studio Ghibli", "anime"],
  ["time travel series", "series"],
];
/** Stand-ins for examples about a format the user doesn't watch. */
const SPARES: Example[] = [
  ["Christopher Nolan", "movie"],
  ["crime series", "series"],
  ["romance anime", "anime"],
  ["superhero anime", "anime"],
  ["romcoms", null],
];
const SHOWN = 5;

/** "Try searching for" examples, only for the formats the user watches. */
export function searchExamples(formats: TitleKind[]): string[] {
  const fits = ([, format]: Example) => format === null || formats.includes(format);
  return [...EXAMPLES.filter(fits), ...SPARES.filter(fits)].slice(0, SHOWN).map(([text]) => text);
}

const RECENT_KEY = "aftercredits.recentSearches";
const RECENT_MAX = 5;

/** The user's last searches on this device, newest first. */
export function readRecentSearches(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((s): s is string => typeof s === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function writeRecentSearches(searches: string[]): string[] {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(searches));
  } catch {
    // Private mode or full storage: they just aren't remembered.
  }
  return searches;
}

/** Puts a search at the top (once). Returns the new list. */
export function addRecentSearch(query: string): string[] {
  const others = readRecentSearches().filter((s) => s.toLowerCase() !== query.toLowerCase());
  return writeRecentSearches([query, ...others].slice(0, RECENT_MAX));
}

export function removeRecentSearch(query: string): string[] {
  return writeRecentSearches(readRecentSearches().filter((s) => s !== query));
}

export function clearRecentSearches(): string[] {
  return writeRecentSearches([]);
}

/** The "no results" hint, for the dropdown and the results page. */
export const NO_RESULTS_HINT = "Try a genre like “horror movies”, or an actor's or studio's name.";
