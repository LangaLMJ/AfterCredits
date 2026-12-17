import type { EntityKind, SearchEntity, SmartQuery } from "./api";
import type { Title } from "../mock/titles";

const ENTITY_KINDS: EntityKind[] = ["person", "company", "collection", "keyword"];

/** What an entity is called on its page. */
export const ENTITY_LABEL: Record<EntityKind, string> = {
  person: "Person",
  company: "Studio",
  collection: "Franchise",
  keyword: "Theme",
};

/** /search page for a query, leaving out the chips the user removed. */
export function searchPath(query: string, without: string[] = []): string {
  const params = new URLSearchParams({ q: query });
  if (without.length > 0) params.set("without", without.join(","));
  return `/search?${params}`;
}

/** /search page with everything by one person or studio, or in one franchise or theme. */
export function entityPath(entity: Pick<SearchEntity, "kind" | "id">): string {
  return `/search?${entity.kind}=${entity.id}`;
}

/** What a /search URL asks for. null = nothing yet. */
export function readSearch(params: URLSearchParams): SmartQuery | null {
  for (const kind of ENTITY_KINDS) {
    const id = params.get(kind);
    if (id && /^\d+$/.test(id)) return { kind, id: Number(id) };
  }
  const q = (params.get("q") ?? "").trim();
  return q ? { q, without: (params.get("without") ?? "").split(",").filter(Boolean) } : null;
}

// TMDB combines some genres for series. The backend treats them the same way.
const COMBINED_GENRES: Record<string, string[]> = {
  "Action & Adventure": ["Action", "Adventure"],
  "Sci-Fi & Fantasy": ["Science Fiction", "Fantasy"],
  "War & Politics": ["War"],
};

export function genresOf(title: Title): string[] {
  return [...new Set(title.genres.flatMap((g) => COMBINED_GENRES[g] ?? [g]))];
}

/** "1980s", or null without a year. */
export function decadeOf(title: Title): string | null {
  return title.year ? `${Math.floor(title.year / 10) * 10}s` : null;
}

/** Has a genre the user chose never to see (same rule as the backend). */
export function isNeverShown(title: Title, neverShow: string[]): boolean {
  return genresOf(title).some((genre) => neverShow.includes(genre));
}
