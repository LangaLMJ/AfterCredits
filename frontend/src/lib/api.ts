import type { Release } from "./releases";
import type { Title, TitleKind } from "../mock/titles";

/** Our FastAPI backend. It holds the TMDB token, so the browser never sees it. */
const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");

interface ApiTitle {
  tmdb_id: number;
  media_type: "movie" | "tv";
  type: TitleKind;
  name: string;
  year: number | null;
  release_date?: string | null;
  vote_average?: number | null;
  vote_count?: number | null;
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
    releaseDate: t.release_date ?? undefined,
    rating: t.vote_average ?? undefined,
    votes: t.vote_count ?? undefined,
    genres: t.genres,
    posterUrl: t.poster_url ?? undefined,
    posterGradient: gradientFor(id),
  };
}

/** The API answered, but with an error. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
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
    throw new ApiError(detail, res.status);
  }
  return (await res.json()) as T;
}

export async function searchTitles(query: string, formats: TitleKind[], signal?: AbortSignal): Promise<Title[]> {
  const params = new URLSearchParams({ q: query, formats: formats.join(",") });
  return (await request<ApiTitle[]>(`/titles/search?${params}`, signal)).map(toTitle);
}

export type EntityKind = "person" | "company" | "collection" | "keyword";

/** A person, studio, franchise or theme. */
export interface SearchEntity {
  kind: EntityKind;
  id: number;
  name: string;
  imageUrl: string | null;
  /** A person's best-known titles (on their own page: "Actor", "Director"…), or a studio's country. */
  detail: string | null;
}

/** One part of how a search was understood, e.g. "Horror". */
export interface SearchChip {
  key: string;
  label: string;
}

export interface SmartResults {
  interpretation: SearchChip[];
  titles: Title[];
  people: SearchEntity[];
  companies: SearchEntity[];
  collections: SearchEntity[];
  keywords: SearchEntity[];
  /** On the page of one person, studio, franchise or theme: who or what it is. */
  entity: SearchEntity | null;
  /** That page has more titles on TMDB than we load. */
  capped: boolean;
}

/** Plain words (`without`: keys of removed chips), or everything for one entity. */
export type SmartQuery = { q: string; without: string[] } | { kind: EntityKind; id: number };

interface ApiEntity {
  id: number;
  name: string;
  image_url: string | null;
  detail: string | null;
}

interface ApiSmartResults {
  interpretation: SearchChip[];
  titles: ApiTitle[];
  people: ApiEntity[];
  companies: ApiEntity[];
  collections: ApiEntity[];
  keywords: ApiEntity[];
  entity?: ApiEntity | null;
  capped?: boolean;
}

/** Search in plain words: "80s action comedies", "movies with Brad Pitt". */
export async function smartSearch(
  query: SmartQuery,
  formats: TitleKind[],
  neverShow: string[],
  signal?: AbortSignal,
): Promise<SmartResults> {
  const params = new URLSearchParams({ formats: formats.join(",") });
  if (neverShow.length > 0) params.set("never_show", neverShow.join(","));
  if ("kind" in query) {
    params.set(query.kind, String(query.id));
  } else {
    params.set("q", query.q);
    if (query.without.length > 0) params.set("without", query.without.join(","));
  }
  const raw = await request<ApiSmartResults>(`/search/smart?${params}`, signal);
  const entities = (kind: EntityKind, list: ApiEntity[]): SearchEntity[] =>
    list.map((e) => ({ kind, id: e.id, name: e.name, imageUrl: e.image_url, detail: e.detail }));
  return {
    interpretation: raw.interpretation,
    titles: raw.titles.map(toTitle),
    people: entities("person", raw.people),
    companies: entities("company", raw.companies),
    collections: entities("collection", raw.collections),
    keywords: entities("keyword", raw.keywords),
    entity: "kind" in query && raw.entity ? entities(query.kind, [raw.entity])[0] : null,
    capped: raw.capped ?? false,
  };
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
  options: { titleIds?: string[]; force?: boolean; today?: string } = {},
): Promise<{ checked: number; refreshed: string[]; notifications: number }> {
  return request(`/titles/refresh-followed`, undefined, { Authorization: `Bearer ${accessToken}` }, {
    method: "POST",
    body: { title_ids: options.titleIds ?? null, force: options.force ?? false, today: options.today ?? null },
  });
}

/** Looks up one title by our id ("movie-27205"). */
export async function getTitle(id: string): Promise<Title> {
  const match = TMDB_ID.exec(id);
  if (!match) throw new Error(`Not a TMDB title id: ${id}`);
  return toTitle(await request<ApiTitle>(`/titles/${match[1]}/${match[2]}`));
}

/** A person, studio, franchise or theme, linking to its /search page. */
export interface Named {
  id: number;
  name: string;
}

export interface CastMember extends Named {
  character: string | null;
  photoUrl: string | null;
}

/** Everything on a title's page. */
export interface TitleDetails {
  title: Title;
  overview: string | null;
  backdropUrl: string | null;
  /** In the user's country, if TMDB knows it. */
  release: Release;
  /** Minutes; movies only. */
  runtime: number | null;
  seasons: number | null;
  episodes: number | null;
  cast: CastMember[];
  directors: Named[];
  creators: Named[];
  companies: Named[];
  collection: Named | null;
  keywords: Named[];
  recommendations: Title[];
}

interface ApiTitleDetails extends ApiTitle {
  overview: string | null;
  backdrop_url: string | null;
  release_date: string | null;
  release_date_precision: Release["precision"];
  runtime: number | null;
  number_of_seasons: number | null;
  number_of_episodes: number | null;
  cast: (Named & { character: string | null; photo_url: string | null })[];
  directors: Named[];
  creators: Named[];
  companies: Named[];
  collection: Named | null;
  keywords: Named[];
  recommendations: ApiTitle[];
}

/** Everything for a title's page. Fails with an ApiError (404) if TMDB has no such title. */
export async function getTitleDetails(id: string, country: string, signal?: AbortSignal): Promise<TitleDetails> {
  const match = TMDB_ID.exec(id);
  if (!match) throw new ApiError("Title not found.", 404);
  const query = country ? `?country=${country}` : "";
  const raw = await request<ApiTitleDetails>(`/titles/${match[1]}/${match[2]}/full${query}`, signal);
  return {
    title: toTitle(raw),
    overview: raw.overview,
    backdropUrl: raw.backdrop_url,
    release: { date: raw.release_date, precision: raw.release_date_precision },
    runtime: raw.runtime,
    seasons: raw.number_of_seasons,
    episodes: raw.number_of_episodes,
    cast: raw.cast.map((c) => ({ id: c.id, name: c.name, character: c.character, photoUrl: c.photo_url })),
    directors: raw.directors,
    creators: raw.creators,
    companies: raw.companies,
    collection: raw.collection,
    keywords: raw.keywords,
    recommendations: raw.recommendations.map(toTitle),
  };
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
  exclude: string[] = [],
  availableOnly = false,
): Promise<{ engineVersion: string; items: Recommendation[] }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (format) params.set("format", format);
  if (exclude.length > 0) params.set("exclude", exclude.join(","));
  if (availableOnly) params.set("available_only", "true");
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

export interface Provider {
  /** TMDB's watch provider id. */
  id: number;
  name: string;
  logoUrl: string | null;
}

/** Streaming, rental and purchase services in a country, in TMDB's order for it. */
export async function getProviders(region: string, signal?: AbortSignal): Promise<Provider[]> {
  const rows = await request<{ id: number; name: string; logo_url: string | null }[]>(
    `/providers?region=${encodeURIComponent(region)}`,
    signal,
  );
  return rows.map((p) => ({ id: p.id, name: p.name, logoUrl: p.logo_url }));
}

export interface AvailabilityRow {
  title_id: string;
  region: string;
  flatrate: number[];
  free: number[];
  ads: number[];
  rent: number[];
  buy: number[];
  tmdb_watch_link: string | null;
  checked_at: string | null;
}

/** Where to watch a title in a country; the backend looks it up again when it's over a day old. */
export async function getAvailability(accessToken: string, titleId: string, region: string, signal?: AbortSignal) {
  const [media, id] = titleId.split("-");
  return request<AvailabilityRow>(`/titles/${media}/${id}/availability?region=${encodeURIComponent(region)}`, signal, {
    Authorization: `Bearer ${accessToken}`,
  });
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
