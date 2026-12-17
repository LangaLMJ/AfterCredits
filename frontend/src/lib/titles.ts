import { getTitle, isTmdbId } from "./api";
import { MOCK_TITLES, type Title } from "../mock/titles";

/** Looks up titles by id: TMDB ids through our backend, plain numbers from the mock catalogue. */
export async function resolveTitles(ids: string[]): Promise<Map<string, Title>> {
  const unique = [...new Set(ids)];
  const found = await Promise.all(
    unique.map((id) => (isTmdbId(id) ? getTitle(id) : Promise.resolve(MOCK_TITLES.find((t) => t.id === id)))),
  );
  const map = new Map<string, Title>();
  found.forEach((title, i) => {
    if (title) map.set(unique[i], title);
  });
  return map;
}

/** Series behaviour (seasons, episodes, "Watching") applies to TV titles, including anime shows. */
export function isSeriesTitle(title: Title): boolean {
  if (isTmdbId(title.id)) return title.id.startsWith("tv-");
  return title.kind !== "movie"; // mock titles
}

/** A title's page, or null for the mock catalogue, which has none. */
export function titlePath(id: string): string | null {
  return isTmdbId(id) ? `/title/${id.replace("-", "/")}` : null;
}
