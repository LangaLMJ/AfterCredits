import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isAbortError } from "./api";
import { errorMessage } from "./db";
import type { WatchEntry } from "./log";
import { onLogChange } from "./log-events";
import { useLogPanel } from "./log-panel-context";
import {
  OUTCOME_STRENGTH,
  deleteFeedback,
  fetchRecommendations,
  logImpressions,
  markImpressionsSkipped,
  saveFeedback,
  setImpressionOutcome,
  type Feedback,
  type Impression,
  type ImpressionOutcome,
  type Recommendation,
} from "./recommendations";
import { REMOVAL_TOAST_MS, useToast } from "./toast-context";
import { useWatchlist } from "./watchlist-context";
import type { TitleKind } from "../mock/titles";

const RECOMMENDATION_COUNT = 12;
/** "Show me different picks" works this many times per browser session. */
export const MAX_REFRESHES = 3;
const REFRESH_KEY = "aftercredits.forYouRefreshes";
/** How long "✓ Added" shows before the card leaves. */
const CONFIRM_MS = 400;
/** Matches the .rec-card.is-leaving transition in index.css. */
const FADE_MS = 250;
const SLIDE_MS = 250;

const FEEDBACK_TOAST: Record<Exclude<Feedback, "not_interested">, string> = {
  more_like_this: "Got it: more like this",
  less_like_this: "Got it: less like this",
};

const LOG_OUTCOMES: ImpressionOutcome[] = ["logged", "loved", "liked", "neutral", "disliked"];

/** Why a card is leaving the row. */
export type ExitReason = "watchlisted" | "hidden" | "logged";
/** "confirm" shows the label, "leaving" fades the card out. */
export interface CardExit {
  reason: ExitReason;
  phase: "confirm" | "leaving";
}

interface Row {
  engineVersion: string;
  /** The cards on screen, including one that's on its way out. */
  items: Recommendation[];
  /** The latest results from the backend; gaps in the row are filled from here. */
  pool: Recommendation[];
}

/** A title the user removed from the row, kept so Undo can put it back. */
interface Removed {
  rec: Recommendation;
  reason: ExitReason;
  format: TitleKind | null;
  /** The titles that were in front of it. */
  before: string[];
  timer?: number;
}

/** This browser session's "Show me different picks". */
interface RefreshSession {
  count: number;
  /** Titles from the sets moved past, per format ("all" = the mix). The next fetch leaves them out. */
  shown: Record<string, string[]>;
}

function readRefreshSession(): RefreshSession {
  try {
    const stored = JSON.parse(sessionStorage.getItem(REFRESH_KEY) ?? "null") as RefreshSession | null;
    if (stored && typeof stored.count === "number" && stored.shown && typeof stored.shown === "object") return stored;
  } catch {
    // Unreadable: start again.
  }
  return { count: 0, shown: {} };
}

function writeRefreshSession(session: RefreshSession): void {
  try {
    sessionStorage.setItem(REFRESH_KEY, JSON.stringify(session));
  } catch {
    // Storage full or blocked: the limit only lasts until the page reloads.
  }
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Adds results that aren't in the row yet to the end, up to a full row. */
function fillRow(items: Recommendation[], pool: Recommendation[], removed: Map<string, Removed>): Recommendation[] {
  const shown = new Set(items.map((i) => i.title.id));
  const next = pool.filter((p) => !shown.has(p.title.id) && !removed.has(p.title.id));
  return [...items, ...next.slice(0, Math.max(0, RECOMMENDATION_COUNT - items.length))];
}

/** Slides cards from where they were to where they are now, and fades new ones in.
 * Works for the desktop grid (cards move between lines) and the phone row alike.
 * Call `capture` just before changing the row. */
function useRowMotion() {
  const rowRef = useRef<HTMLDivElement>(null);
  const before = useRef<Map<string, DOMRect> | null>(null);

  const cards = () => [...(rowRef.current?.querySelectorAll<HTMLElement>("[data-title-id]") ?? [])];

  const capture = useCallback(() => {
    if (prefersReducedMotion()) return;
    before.current = new Map(cards().map((el) => [el.dataset.titleId ?? "", el.getBoundingClientRect()]));
  }, []);

  useLayoutEffect(() => {
    const old = before.current;
    if (!old) return;
    before.current = null;
    for (const el of cards()) {
      const from = old.get(el.dataset.titleId ?? "");
      if (!from) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SLIDE_MS, easing: "ease" });
        continue;
      }
      const to = el.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (dx === 0 && dy === 0) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
        duration: SLIDE_MS,
        easing: "ease",
      });
    }
  });

  return { rowRef, capture };
}

/** The "For you" row: loads it, records impressions, and moves cards out (and back, on
 * Undo) when the user adds a title to the watchlist, hides it or logs it. */
export function useRecommendationRow(log: WatchEntry[] | undefined) {
  const { logVersion } = useLogPanel();
  const { ids: watchlistIds, savedVersion, remove: removeFromWatchlist } = useWatchlist();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const { rowRef, capture } = useRowMotion();

  const [row, setRow] = useState<Row | null>(null);
  const [error, setError] = useState("");
  /** null = "All": the balanced mix across the user's formats. */
  const [format, setFormat] = useState<TitleKind | null>(null);
  /** Bumped to refetch (Retry, feedback, filling a gap). */
  const [fetchKey, setFetchKey] = useState(0);
  /** Fades the row while it refreshes after "More/Less like this". */
  const [refreshing, setRefreshing] = useState(false);
  const [exits, setExits] = useState<Map<string, CardExit>>(new Map());
  /** The trailer opens inside its card, so that card has to stay until it's closed. */
  const [trailerId, setTrailerId] = useState<string | null>(null);
  const [refreshSession, setRefreshSession] = useState(readRefreshSession);
  /** Goes up with each "Show me different picks", so the new set can fade in. */
  const [setNumber, setSetNumber] = useState(0);
  const [changingSet, setChangingSet] = useState(false);
  const changeSetController = useRef<AbortController | null>(null);

  const removed = useRef(new Map<string, Removed>());
  /** Log entry id → title id, for cards that left because they were logged. */
  const loggedEntries = useRef(new Map<number, string>());
  /** The next fetch only fills gaps instead of replacing the whole row. */
  const fillOnly = useRef(false);
  const itemsRef = useRef<Recommendation[]>([]);
  const formatRef = useRef(format);
  const shownBefore = useMemo(() => refreshSession.shown[format ?? "all"] ?? [], [refreshSession, format]);
  const shownBeforeRef = useRef(shownBefore);
  useLayoutEffect(() => {
    itemsRef.current = row?.items ?? [];
    formatRef.current = format;
    shownBeforeRef.current = shownBefore;
  }, [row, format, shownBefore]);

  // ---------- Impressions ----------

  /** Impressions shown on this visit, by title id. id -1 = still being saved. */
  const impressions = useRef(new Map<string, Impression>());
  /** Outcome updates run one at a time, so a quick Undo can't be overtaken. */
  const outcomeQueue = useRef<Promise<void>>(Promise.resolve());

  const saveOutcome = useCallback((imp: Impression) => {
    const { id, outcome } = imp;
    if (id < 0) return; // sent once the impression itself is saved
    outcomeQueue.current = outcomeQueue.current
      .then(() => setImpressionOutcome(id, outcome))
      .catch((err) => console.warn("Couldn't update impression:", errorMessage(err)));
  }, []);

  const recordOutcome = useCallback(
    (titleId: string, outcome: ImpressionOutcome) => {
      const imp = impressions.current.get(titleId);
      if (!imp || imp.outcome === outcome) return;
      if (imp.outcome && OUTCOME_STRENGTH[imp.outcome] > OUTCOME_STRENGTH[outcome]) return;
      imp.outcome = outcome;
      saveOutcome(imp);
    },
    [saveOutcome],
  );

  /** Undo: forgets the outcome, if it's still one of these. */
  const clearOutcome = useCallback(
    (titleId: string, outcomes: ImpressionOutcome[]) => {
      const imp = impressions.current.get(titleId);
      if (!imp?.outcome || !outcomes.includes(imp.outcome)) return;
      imp.outcome = null;
      saveOutcome(imp);
    },
    [saveOutcome],
  );

  // Log an impression for each recommendation the first time it's shown on this visit.
  useEffect(() => {
    if (!row) return;
    const fresh = row.items
      .map((rec, position) => ({
        titleId: rec.title.id,
        titleKind: rec.title.kind,
        position,
        reasonText: rec.reasons.join(" · "),
        isExploration: rec.isExploration,
      }))
      .filter((item) => !impressions.current.has(item.titleId));
    if (fresh.length === 0) return;
    for (const item of fresh) {
      impressions.current.set(item.titleId, { id: -1, titleId: item.titleId, shownAt: "", outcome: null });
    }
    logImpressions(fresh, row.engineVersion)
      .then((saved) =>
        saved.forEach((imp) => {
          // Keep anything the user did while the impression was being saved.
          const outcome = impressions.current.get(imp.titleId)?.outcome ?? null;
          const current = { ...imp, outcome };
          impressions.current.set(imp.titleId, current);
          if (outcome) saveOutcome(current);
        }),
      )
      .catch((err) => {
        // Analytics only: never get in the user's way.
        console.warn("Couldn't log impressions:", errorMessage(err));
        fresh.forEach((item) => impressions.current.delete(item.titleId));
      });
  }, [row, saveOutcome]);

  // Logged (with or without an opinion) after being recommended.
  useEffect(() => {
    for (const { entry } of log ?? []) {
      const imp = impressions.current.get(entry.titleId);
      if (imp && imp.id > 0 && new Date(entry.createdAt) > new Date(imp.shownAt)) {
        recordOutcome(entry.titleId, entry.opinion ?? "logged");
      }
    }
  }, [log, recordOutcome]);

  // ---------- Loading ----------

  // On mount, after every log change, and after feedback/Retry. Also once a watchlist add
  // is saved: the backend then leaves that title out, which gives us the next one.
  // It recomputes as soon as any of these change and caches for 10 minutes otherwise.
  const seenVersion = useRef(savedVersion);
  useEffect(() => {
    const controller = new AbortController();
    const fill = fillOnly.current || seenVersion.current !== savedVersion;
    fillOnly.current = false;
    seenVersion.current = savedVersion;
    // Sets already moved past stay away, also after a reload in the same session.
    fetchRecommendations(RECOMMENDATION_COUNT, format, controller.signal, shownBeforeRef.current)
      .then(({ engineVersion, items }) => {
        if (controller.signal.aborted) return;
        if (fill) capture();
        setRow((prev) => ({
          engineVersion,
          items: fillRow(fill && prev ? prev.items : [], items, removed.current),
          pool: items,
        }));
        setError("");
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [logVersion, savedVersion, fetchKey, format, capture]);

  /** Fetches the next recommendation(s) for the gap a removed card leaves. */
  function fetchNext() {
    fillOnly.current = true;
    setFetchKey((k) => k + 1);
  }

  function retry() {
    setRow(null);
    setError("");
    setFetchKey((k) => k + 1);
  }

  function changeFormat(value: TitleKind | null) {
    if (value === format) return;
    changeSetController.current?.abort();
    setChangingSet(false);
    setRow(null);
    setError("");
    setFormat(value);
  }

  // ---------- Cards leaving and coming back ----------

  const setExit = useCallback((titleId: string, exit: CardExit | null) => {
    setExits((prev) => {
      const next = new Map(prev);
      if (exit) next.set(titleId, exit);
      else next.delete(titleId);
      return next;
    });
  }, []);

  /** Label for 400 ms, fade for 250 ms, then the card is gone and the rest slide over.
   * With reduced motion it's removed straight away. */
  const removeCard = useCallback(
    (titleId: string, reason: ExitReason) => {
      const items = itemsRef.current;
      const index = items.findIndex((i) => i.title.id === titleId);
      if (index < 0 || removed.current.has(titleId)) return;
      const entry: Removed = {
        rec: items[index],
        reason,
        format: formatRef.current,
        before: items.slice(0, index).map((i) => i.title.id),
      };
      removed.current.set(titleId, entry);

      const finish = () => {
        capture();
        setExit(titleId, null);
        setRow(
          (prev) =>
            prev && {
              ...prev,
              items: fillRow(prev.items.filter((i) => i.title.id !== titleId), prev.pool, removed.current),
            },
        );
      };
      if (prefersReducedMotion()) {
        finish();
        return;
      }
      setExit(titleId, { reason, phase: "confirm" });
      entry.timer = window.setTimeout(() => {
        setExit(titleId, { reason, phase: "leaving" });
        entry.timer = window.setTimeout(finish, FADE_MS);
      }, CONFIRM_MS);
    },
    [capture, setExit],
  );

  /** Puts a removed card back where it was. Its replacement, if any, makes room. */
  const restoreCard = useCallback(
    (titleId: string) => {
      const entry = removed.current.get(titleId);
      if (!entry) return;
      window.clearTimeout(entry.timer);
      removed.current.delete(titleId);
      capture();
      setExit(titleId, null);
      if (entry.format !== formatRef.current) return; // the row shows another format now
      setRow((prev) => {
        if (!prev || prev.items.some((i) => i.title.id === titleId)) return prev;
        // After the closest earlier neighbour that's still here.
        const index = prev.items.findLastIndex((i) => entry.before.includes(i.title.id)) + 1;
        const items = [...prev.items.slice(0, index), entry.rec, ...prev.items.slice(index)];
        return { ...prev, items: items.slice(0, RECOMMENDATION_COUNT) };
      });
    },
    [capture, setExit],
  );

  useEffect(() => {
    const entries = removed.current;
    const controller = changeSetController;
    return () => {
      entries.forEach((entry) => window.clearTimeout(entry.timer));
      controller.current?.abort();
    };
  }, []);

  // ---------- Show me different picks ----------

  /** The next 12: everything shown so far is left out. Titles in the set they move past
   * that weren't touched count as skipped. */
  async function showDifferentPicks() {
    if (!row || changingSet || refreshSession.count >= MAX_REFRESHES) return;
    const key = format ?? "all";
    const current = row.items.map((rec) => rec.title.id);
    const exclude = [...new Set([...shownBefore, ...current])];
    const controller = new AbortController();
    changeSetController.current = controller;
    setChangingSet(true);
    try {
      const { engineVersion, items } = await fetchRecommendations(RECOMMENDATION_COUNT, format, controller.signal, exclude);
      if (controller.signal.aborted) return;
      if (items.length === 0) {
        showToast({ message: "No other picks right now. Try another format." });
        return;
      }
      const skipped = current.flatMap((id) => {
        const imp = impressions.current.get(id);
        return imp && imp.id > 0 && !imp.outcome ? [imp.id] : [];
      });
      markImpressionsSkipped(skipped).catch((err) => console.warn("Couldn't save skips:", errorMessage(err)));
      const next = { count: refreshSession.count + 1, shown: { ...refreshSession.shown, [key]: exclude } };
      writeRefreshSession(next);
      setRefreshSession(next);
      setRow({ engineVersion, items: fillRow([], items, removed.current), pool: items });
      setSetNumber((n) => n + 1);
      // Clicked at the bottom of the grid: back up to the start of the new set.
      requestAnimationFrame(() => {
        const section = rowRef.current?.closest("section");
        if (section && section.getBoundingClientRect().top < 0) {
          section.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
        }
      });
    } catch (err) {
      if (!isAbortError(err)) showToast({ message: `Couldn't load new picks: ${errorMessage(err)}` });
    } finally {
      if (changeSetController.current === controller) {
        changeSetController.current = null;
        setChangingSet(false);
      }
    }
  }

  // Watchlist: follows the saved ids, so it works wherever the title was added (card,
  // trailer, log panel, search), and an Undo or a failed save brings the card back.
  useEffect(() => {
    for (const id of watchlistIds) {
      recordOutcome(id, "watchlisted");
      // oxlint-disable-next-line react/set-state-in-effect -- starts a timed exit when the shared watchlist changes
      if (id !== trailerId) removeCard(id, "watchlisted");
    }
    for (const [id, imp] of impressions.current) {
      if (imp.outcome === "watchlisted" && !watchlistIds.has(id)) clearOutcome(id, ["watchlisted"]);
    }
    for (const [id, entry] of removed.current) {
      if (entry.reason === "watchlisted" && !watchlistIds.has(id)) restoreCard(id);
    }
  }, [watchlistIds, trailerId, row, recordOutcome, clearOutcome, removeCard, restoreCard]);

  // Logging. The fetch comes from logVersion, which goes up right after this event.
  useEffect(
    () =>
      onLogChange((change) => {
        if (change.type === "saved") {
          const { id, titleId } = change.entry;
          const already = removed.current.get(titleId);
          // Logging takes a title off the watchlist; that mustn't bring the card back.
          if (already) already.reason = "logged";
          else removeCard(titleId, "logged");
          if (!removed.current.has(titleId)) return;
          loggedEntries.current.set(id, titleId);
          fillOnly.current = true;
        } else if (change.deletedId !== undefined) {
          const titleId = loggedEntries.current.get(change.deletedId);
          if (!titleId) return;
          loggedEntries.current.delete(change.deletedId);
          clearOutcome(titleId, LOG_OUTCOMES);
          restoreCard(titleId);
          fillOnly.current = true;
        }
      }),
    [removeCard, restoreCard, clearOutcome],
  );

  // ---------- Card actions ----------

  function showAddedToast(titleId: string) {
    showToast({
      message: "Added to watchlist",
      durationMs: REMOVAL_TOAST_MS,
      action: {
        label: "Undo",
        onClick: () => {
          clearOutcome(titleId, ["watchlisted"]); // also when they've left the page
          removeFromWatchlist(titleId).catch((err) =>
            showToast({ message: `Couldn't undo: ${errorMessage(err)}` }),
          );
        },
      },
      secondaryAction: { label: "View", onClick: () => void navigate("/watchlist") },
    });
  }

  function closeTrailer(titleId: string) {
    setTrailerId(null);
    if (watchlistIds.has(titleId)) showAddedToast(titleId);
  }

  async function hide(titleId: string) {
    removeCard(titleId, "hidden");
    recordOutcome(titleId, "dismissed");
    const saving = saveFeedback(titleId, "not_interested");

    const undo = async () => {
      restoreCard(titleId);
      clearOutcome(titleId, ["dismissed"]);
      const feedbackId = await saving.catch(() => null);
      if (feedbackId === null) return; // never saved: already handled below
      try {
        await deleteFeedback(feedbackId);
      } catch (err) {
        removeCard(titleId, "hidden");
        recordOutcome(titleId, "dismissed");
        showToast({ message: `Couldn't undo: ${errorMessage(err)}` });
      }
    };
    showToast({
      message: "Hidden from recommendations",
      durationMs: REMOVAL_TOAST_MS,
      action: { label: "Undo", onClick: () => void undo() },
    });

    try {
      await saving;
      fetchNext();
    } catch (err) {
      restoreCard(titleId);
      clearOutcome(titleId, ["dismissed"]);
      showToast({ message: `Couldn't save: ${errorMessage(err)}` });
    }
  }

  async function giveFeedback(titleId: string, feedback: Feedback) {
    if (feedback === "not_interested") return hide(titleId);
    setRefreshing(true);
    try {
      await saveFeedback(titleId, feedback);
      showToast({ message: FEEDBACK_TOAST[feedback] });
      setFetchKey((k) => k + 1);
    } catch (err) {
      setRefreshing(false);
      showToast({ message: `Couldn't save: ${errorMessage(err)}` });
    }
  }

  return {
    rowRef,
    items: row?.items ?? null,
    exits,
    error,
    format,
    refreshing,
    changeFormat,
    setNumber,
    changingSet,
    refreshesLeft: Math.max(0, MAX_REFRESHES - refreshSession.count),
    showDifferentPicks: () => void showDifferentPicks(),
    retry,
    giveFeedback,
    recordOutcome,
    showAddedToast,
    openTrailer: setTrailerId,
    closeTrailer,
  };
}
