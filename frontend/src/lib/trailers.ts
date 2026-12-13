import { useSyncExternalStore } from "react";
import { getTrailer, type Trailer } from "./api";
import { supabase } from "./supabase";

export type TrailerLookup =
  | { status: "idle" }
  | { status: "loading"; promise: Promise<Trailer | null> }
  | { status: "ready"; trailer: Trailer }
  | { status: "none" }
  | { status: "error" };

const IDLE: TrailerLookup = { status: "idle" };
// One lookup per title (+ season) for the whole session, shared by every button.
const lookups = new Map<string, TrailerLookup>();
const listeners = new Set<() => void>();

function keyFor(titleId: string, season?: number | null) {
  return season ? `${titleId}#${season}` : titleId;
}

function set(key: string, value: TrailerLookup) {
  lookups.set(key, value);
  listeners.forEach((l) => l());
}

/** Looks up a trailer once (lazily: on hover, focus or click) and remembers the answer. */
export function loadTrailer(titleId: string, season?: number | null): Promise<Trailer | null> {
  const key = keyFor(titleId, season);
  const current = lookups.get(key);
  if (current?.status === "loading") return current.promise;
  if (current?.status === "ready") return Promise.resolve(current.trailer);
  if (current?.status === "none") return Promise.resolve(null);
  const promise = getTrailer(titleId, season).then(
    (trailer) => {
      set(key, trailer ? { status: "ready", trailer } : { status: "none" });
      return trailer;
    },
    (err: unknown) => {
      set(key, { status: "error" }); // try again on the next click
      throw err;
    },
  );
  set(key, { status: "loading", promise });
  return promise;
}

export function prefetchTrailer(titleId: string, season?: number | null): void {
  loadTrailer(titleId, season).catch(() => {});
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTrailerLookup(titleId: string, season?: number | null): TrailerLookup {
  const key = keyFor(titleId, season);
  return useSyncExternalStore(subscribe, () => lookups.get(key) ?? IDLE);
}

/** Watching a trailer for 10+ seconds is a weak taste signal. Not a log entry. */
export async function recordTrailerView(titleId: string, watchedSeconds: number): Promise<number> {
  const { data, error } = await supabase
    .from("trailer_views")
    .insert({ title_id: titleId, watched_seconds: Math.round(watchedSeconds) })
    .select("id")
    .single<{ id: number }>();
  if (error) throw error;
  return data.id;
}

export async function updateTrailerView(id: number, watchedSeconds: number): Promise<void> {
  const { error } = await supabase
    .from("trailer_views")
    .update({ watched_seconds: Math.round(watchedSeconds) })
    .eq("id", id);
  if (error) throw error;
}

// --- YouTube IFrame API (only loaded when a trailer is opened) ---------------
interface YTPlayer {
  destroy(): void;
}
interface YTNamespace {
  Player: new (
    el: HTMLIFrameElement,
    options: { events: { onStateChange: (e: { data: number }) => void } },
  ) => YTPlayer;
  PlayerState: { PLAYING: number };
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytPromise: Promise<YTNamespace> | null = null;

export function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  ytPromise ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      ytPromise = null;
      reject(new Error("Couldn't load the YouTube player API"));
    };
    document.head.appendChild(script);
  });
  return ytPromise;
}

export type { YTPlayer };
