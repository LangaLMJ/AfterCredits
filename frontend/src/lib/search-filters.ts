import { ALL_FORMATS } from "./db";
import { decadeOf, genresOf } from "./search";
import type { Title, TitleKind } from "../mock/titles";

export type Sort = "popular" | "newest" | "oldest" | "rating";

export const SORTS: { value: Sort; label: string }[] = [
  { value: "popular", label: "Popular" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "rating", label: "Highest rated" },
];

export interface SearchFilters {
  format: TitleKind | null;
  /** "1990s" */
  decade: string | null;
  /** Titles with any of these. Empty = all. */
  genres: string[];
}

export interface Option {
  value: string;
  count: number;
}

/** The filters in a /search URL. */
export function readFilters(params: URLSearchParams): SearchFilters {
  return {
    format: ALL_FORMATS.find((f) => f === params.get("format")) ?? null,
    decade: params.get("decade") || null,
    genres: [...new Set((params.get("genre") ?? "").split(",").filter(Boolean))],
  };
}

export function readSort(params: URLSearchParams): Sort {
  return SORTS.find((s) => s.value === params.get("sort"))?.value ?? "popular";
}

/** A copy of the URL's parameters with these filters and sort; the defaults are left out. */
export function writeFilters(params: URLSearchParams, filters: SearchFilters, sort: Sort): URLSearchParams {
  const next = new URLSearchParams(params);
  const values = {
    format: filters.format,
    decade: filters.decade,
    genre: filters.genres.join(","),
    sort: sort === "popular" ? null : sort,
  };
  for (const [name, value] of Object.entries(values)) {
    if (value) next.set(name, value);
    else next.delete(name);
  }
  return next;
}

export function filterTitles(titles: Title[], { format, decade, genres }: SearchFilters): Title[] {
  return titles.filter(
    (title) =>
      (!format || title.kind === format) &&
      (!decade || decadeOf(title) === decade) &&
      (genres.length === 0 || genresOf(title).some((genre) => genres.includes(genre))),
  );
}

function count(titles: Title[], valuesOf: (title: Title) => string[], selected: string[]): Option[] {
  // What's selected stays in the list even at 0, so it can be turned off there.
  const counts = new Map(selected.map((value) => [value, 0]));
  for (const value of titles.flatMap(valuesOf)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, count: n }));
}

/** What each filter can be set to, with how many titles that gives while the others stay as they are. */
export function filterOptions(titles: Title[], filters: SearchFilters) {
  const forFormat = filterTitles(titles, { ...filters, format: null });
  const decadesOf = (title: Title) => [decadeOf(title)].filter((d) => d !== null);
  return {
    formats: count(forFormat, (title) => [title.kind], filters.format ? [filters.format] : []),
    allFormats: forFormat.length,
    decades: count(
      filterTitles(titles, { ...filters, decade: null }),
      decadesOf,
      filters.decade ? [filters.decade] : [],
    ).sort((a, b) => b.value.localeCompare(a.value)),
    genres: count(filterTitles(titles, { ...filters, genres: [] }), genresOf, filters.genres).sort(
      (a, b) => b.count - a.count || a.value.localeCompare(b.value),
    ),
  };
}

/** Pulls titles with few votes towards an average score, so one 10/10 vote doesn't win. */
function weightedRating({ rating = 0, votes = 0 }: Title): number {
  const typicalVotes = 200;
  const typicalRating = 6.5;
  return (votes * rating + typicalVotes * typicalRating) / (votes + typicalVotes);
}

/** "popular" is the order the titles came in. */
export function sortTitles(titles: Title[], sort: Sort): Title[] {
  if (sort === "popular") return titles;
  if (sort === "rating") return [...titles].sort((a, b) => weightedRating(b) - weightedRating(a));
  return [...titles].sort((a, b) => {
    // No date goes last either way.
    if (!a.releaseDate || !b.releaseDate) return Number(!a.releaseDate) - Number(!b.releaseDate);
    const oldestFirst = a.releaseDate.localeCompare(b.releaseDate);
    return sort === "oldest" ? oldestFirst : -oldestFirst;
  });
}
