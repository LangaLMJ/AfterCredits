import type { Title, TitleKind } from "../mock/titles";

/** Our FastAPI backend. It holds the TMDB token, so the browser never sees it. */
const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");

interface ApiTitle {
  tmdb_id: number;
  media_type: "movie" | "tv";
  type: TitleKind;
  name: string;
  year: number | null;
  poster_url: string | null;
  genres: string[];
  original_language: string;
  origin_country: string[];
}

const GRADIENTS = [
  ["#ff7a59", "#7b2ff7"],
  ["#36d1dc", "#5b86e5"],
  ["#f7971e", "#ffd200"],
  ["#c471f5", "#fa71cd"],
  ["#11998e", "#38ef7d"],
  ["#3a1c71", "#d76d77"],
  ["#1e3c72", "#2a5298"],
  ["#4568dc", "#b06ab3"],
];

/** Same title → same fallback gradient every time. */
function gradientFor(id: string): string {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const [from, to] = GRADIENTS[hash % GRADIENTS.length];
  return `linear-gradient(160deg, ${from}, ${to})`;
}

/** Title ids look like "movie-27205" or "tv-1396" (TMDB ids are only unique per media type). */
const TMDB_ID = /^(movie|tv)-(\d+)$/;

export function isTmdbId(id: string): boolean {
  return TMDB_ID.test(id);
}

function toTitle(t: ApiTitle): Title {
  const id = `${t.media_type}-${t.tmdb_id}`;
  return {
    id,
    name: t.name,
    kind: t.type,
    year: t.year,
    genres: t.genres,
    posterUrl: t.poster_url ?? undefined,
    posterGradient: gradientFor(id),
  };
}

async function request<T>(
  path: string,
  signal?: AbortSignal,
  headers?: HeadersInit,
  init?: { method: "POST"; body: unknown },
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      signal,
      method: init?.method ?? "GET",
      headers: init ? { "Content-Type": "application/json", ...headers } : headers,
      body: init ? JSON.stringify(init.body) : undefined,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Couldn't reach the AfterCredits API. Is the backend running?");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
    const detail = typeof body?.detail === "string" ? body.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function searchTitles(query: string, formats: TitleKind[], signal?: AbortSignal): Promise<Title[]> {
  const params = new URLSearchParams({ q: query, formats: formats.join(",") });
  return (await request<ApiTitle[]>(`/titles/search?${params}`, signal)).map(toTitle);
}

export async function getOnboardingTitles(
  formats: TitleKind[],
  region: string,
  signal?: AbortSignal,
): Promise<Title[]> {
  const params = new URLSearchParams({ formats: formats.join(",") });
  if (region) params.set("region", region);
  return (await request<ApiTitle[]>(`/titles/onboarding?${params}`, signal)).map(toTitle);
}

/** Asks the backend to refresh TMDB episode data in the `titles` cache (as this user).
 * No ids = the series they're watching and their watchlist, which also creates any new
 * notifications. Only data older than 12 hours is refreshed unless `force`. */
export async function refreshSeries(
  accessToken: string,
  options: { titleIds?: string[]; force?: boolean } = {},
): Promise<{ checked: number; refreshed: string[]; notifications: number }> {
  return request(`/titles/refresh-followed`, undefined, { Authorization: `Bearer ${accessToken}` }, {
    method: "POST",
    body: { title_ids: options.titleIds ?? null, force: options.force ?? false },
  });
}

/** Looks up one title by our id ("movie-27205"). */
export async function getTitle(id: string): Promise<Title> {
  const match = TMDB_ID.exec(id);
  if (!match) throw new Error(`Not a TMDB title id: ${id}`);
  return toTitle(await request<ApiTitle>(`/titles/${match[1]}/${match[2]}`));
}

export interface Recommendation {
  title: Title;
  score: number;
  /** Up to two short reasons, e.g. "Because you loved Shaun of the Dead". */
  reasons: string[];
  /** A "Something different" pick outside the user's usual taste. */
  isExploration: boolean;
}

interface ApiRecommendations {
  engine_version: string;
  items: { title: ApiTitle; score: number; reasons: string[]; is_exploration: boolean }[];
}

/** Personal recommendations. The backend reads the user's log with their own token (RLS applies). */
export async function getRecommendations(
  accessToken: string,
  limit = 12,
  format: TitleKind | null = null,
  signal?: AbortSignal,
): Promise<{ engineVersion: string; items: Recommendation[] }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (format) params.set("format", format);
  const data = await request<ApiRecommendations>(`/recommendations?${params}`, signal, {
    Authorization: `Bearer ${accessToken}`,
  });
  return {
    engineVersion: data.engine_version,
    items: data.items.map((r) => ({
      title: toTitle(r.title),
      score: r.score,
      reasons: r.reasons,
      isExploration: r.is_exploration,
    })),
  };
}

export interface Trailer {
  youtubeKey: string;
  name: string;
  language: string | null;
}

/** The best YouTube trailer for a title (or one season of a series), or null. */
export async function getTrailer(id: string, season?: number | null): Promise<Trailer | null> {
  const match = TMDB_ID.exec(id);
  if (!match) return null; // mock titles have no trailers
  const query = season && match[1] === "tv" ? `?season=${season}` : "";
  const raw = await request<{ youtube_key: string; name: string; language: string | null } | null>(
    `/titles/${match[1]}/${match[2]}/trailer${query}`,
  );
  return raw ? { youtubeKey: raw.youtube_key, name: raw.name, language: raw.language } : null;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}
