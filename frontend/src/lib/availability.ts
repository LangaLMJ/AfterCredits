import { useEffect, useState, useSyncExternalStore } from "react";
import { getAvailability, getProviders, isTmdbId, type AvailabilityRow, type Provider } from "./api";
import { useProfile } from "./profile-context";
import { accessToken } from "./series";
import { supabase } from "./supabase";

/** How a title is offered, from TMDB's streaming data (by JustWatch). */
export type OfferType = "flatrate" | "free" | "ads" | "rent" | "buy";

export const OFFER_LABELS: Record<OfferType, string> = {
  flatrate: "Stream",
  free: "Free",
  ads: "With ads",
  rent: "Rent",
  buy: "Buy",
};
export const OFFER_TYPES = Object.keys(OFFER_LABELS) as OfferType[];

export interface Availability {
  titleId: string;
  region: string;
  /** Provider ids for each type, in TMDB's order. */
  offers: Record<OfferType, number[]>;
  /** TMDB's page with every option. */
  link: string | null;
  checkedAt: string | null;
}

function fromRow(row: AvailabilityRow): Availability {
  return {
    titleId: row.title_id,
    region: row.region,
    offers: { flatrate: row.flatrate, free: row.free, ads: row.ads, rent: row.rent, buy: row.buy },
    link: row.tmdb_watch_link,
    checkedAt: row.checked_at,
  };
}

// ---------- Services in a country ----------

const providerLists = new Map<string, Promise<Provider[]>>();

/** Cached for the visit; a failed load is tried again next time. */
export function loadProviders(region: string): Promise<Provider[]> {
  let list = providerLists.get(region);
  if (!list) {
    list = getProviders(region);
    providerLists.set(region, list);
    list.catch(() => providerLists.delete(region));
  }
  return list;
}

interface ProvidersState {
  region: string;
  providers: Provider[] | null;
  error: string;
}

/** The services in a country. null while loading (or with no country). */
export function useProviders(region: string): { providers: Provider[] | null; byId: Map<number, Provider>; error: string } {
  const [state, setState] = useState<ProvidersState>({ region: "", providers: null, error: "" });
  useEffect(() => {
    if (!region) return;
    let cancelled = false;
    loadProviders(region)
      .then((providers) => !cancelled && setState({ region, providers, error: "" }))
      .catch((err: Error) => !cancelled && setState({ region, providers: null, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [region]);
  const current = state.region === region ? state : { providers: null, error: "" };
  return { ...current, byId: new Map((current.providers ?? []).map((p) => [p.id, p])) };
}

// ---------- Where each title is offered ----------

/** "ZA|movie-1" → the saved row; null = nothing saved yet. */
const store = new Map<string, Availability | null>();
const listeners = new Set<() => void>();
let version = 0;
const queued = new Map<string, Set<string>>();
let flushTimer: number | undefined;

const keyOf = (region: string, titleId: string) => `${region}|${titleId}`;

function changed() {
  version += 1;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads what's saved, many titles in one query. Titles nobody has looked up stay without. */
async function flush() {
  flushTimer = undefined;
  const batches = [...queued];
  queued.clear();
  for (const [region, ids] of batches) {
    const wanted = [...ids];
    try {
      const { data, error } = await supabase
        .from("title_availability")
        .select("title_id, region, flatrate, free, ads, rent, buy, tmdb_watch_link, checked_at")
        .eq("region", region)
        .in("title_id", wanted)
        .returns<AvailabilityRow[]>();
      if (error) throw error;
      for (const id of wanted) store.set(keyOf(region, id), null);
      for (const row of data) store.set(keyOf(region, row.title_id), fromRow(row));
    } catch (err) {
      console.warn("Couldn't load where to watch", err);
      for (const id of wanted) store.set(keyOf(region, id), null);
    }
  }
  changed();
}

function want(region: string, titleId: string) {
  if (!region || !isTmdbId(titleId) || store.has(keyOf(region, titleId))) return;
  const ids = queued.get(region) ?? new Set();
  ids.add(titleId);
  queued.set(region, ids);
  flushTimer ??= window.setTimeout(() => void flush(), 0);
}

/** Looks it up on TMDB if the saved data is over a day old (title page). */
export async function refreshAvailability(titleId: string, region: string, signal?: AbortSignal): Promise<Availability> {
  const row = fromRow(await getAvailability(await accessToken(), titleId, region, signal));
  store.set(keyOf(region, titleId), row);
  changed();
  return row;
}

/** Re-renders when any saved availability arrives. */
function useStoreVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** What's saved for a title in the user's country: undefined while loading, null if nothing. */
export function useAvailability(titleId: string): Availability | null | undefined {
  const country = useProfile().profile?.country ?? "";
  useStoreVersion();
  useEffect(() => want(country, titleId), [country, titleId]);
  return store.get(keyOf(country, titleId));
}

// ---------- Badges ----------

export interface Badge {
  label: string;
  provider: Provider;
  /** On one of the user's services. */
  mine: boolean;
}

/** "On Netflix" for one of the user's services; otherwise the first subscription service;
 * otherwise "Rent on…" or "Buy on…". */
export function badgeFor(a: Availability | null | undefined, services: number[], byId: Map<number, Provider>): Badge | null {
  if (!a) return null;
  const known = (ids: number[]) => ids.filter((id) => byId.has(id));
  const streaming = known([...a.offers.flatrate, ...a.offers.free, ...a.offers.ads]);
  const mine = streaming.find((id) => services.includes(id));
  if (mine !== undefined) return { label: `On ${byId.get(mine)!.name}`, provider: byId.get(mine)!, mine: true };
  const [stream] = known(a.offers.flatrate);
  if (stream !== undefined) return { label: `On ${byId.get(stream)!.name}`, provider: byId.get(stream)!, mine: false };
  for (const type of ["rent", "buy"] as const) {
    const [id] = known(a.offers[type]);
    if (id !== undefined) return { label: `${OFFER_LABELS[type]} on ${byId.get(id)!.name}`, provider: byId.get(id)!, mine: false };
  }
  return null;
}

/** The badge for a title, for the signed-in user. */
export function useBadge(titleId: string): Badge | null {
  const { profile } = useProfile();
  const availability = useAvailability(titleId);
  const { byId } = useProviders(availability ? (profile?.country ?? "") : "");
  return badgeFor(availability, profile?.services ?? [], byId);
}

/** Whether any of these titles shows a badge (for the JustWatch credit under a list). */
export function useAnyBadge(titleIds: string[]): boolean {
  const { profile } = useProfile();
  const country = profile?.country ?? "";
  useStoreVersion();
  const rows = titleIds.map((id) => store.get(keyOf(country, id)));
  const { byId } = useProviders(rows.some(Boolean) ? country : "");
  return rows.some((row) => badgeFor(row, profile?.services ?? [], byId) !== null);
}
