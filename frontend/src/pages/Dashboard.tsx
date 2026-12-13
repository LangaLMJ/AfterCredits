import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, CheckCheck, Plus, RotateCcw, Sparkles } from "lucide-react";
import Navbar from "../components/Navbar";
import RecommendationCard, { RecommendationSkeleton } from "../components/RecommendationCard";
import TitleCard from "../components/TitleCard";
import TmdbAttribution from "../components/TmdbAttribution";
import { isAbortError } from "../lib/api";
import { ALL_FORMATS, errorMessage, getProfile } from "../lib/db";
import { deleteLogEntry, getWatchLog, insertLogEntry, type WatchEntry } from "../lib/log";
import { useLogPanel } from "../lib/log-panel-context";
import { dismissPrompt, getDismissedPrompts } from "../lib/prompts";
import {
  exactEpisode,
  isCaughtUp,
  isCaughtUpAt,
  newSinceCaughtUp,
  nextAirLabel,
  nextEpisode,
  progressFraction,
  progressLabel,
  readSeriesInfo,
  refreshFollowedSeries,
  seasonStillAiring,
  type SeriesInfo,
} from "../lib/series";
import {
  OUTCOME_STRENGTH,
  fetchRecommendations,
  logImpressions,
  saveFeedback,
  setImpressionOutcome,
  type Feedback,
  type Impression,
  type ImpressionOutcome,
  type Recommendation,
} from "../lib/recommendations";
import { isSeriesTitle } from "../lib/titles";
import { useToast } from "../lib/toast-context";
import { useWatchlist } from "../lib/watchlist-context";
import type { TitleKind } from "../mock/titles";

/** Once someone has logged this many titles we stop saying we're still learning. */
const LEARNING_THRESHOLD = 20;
/** Ask "Still watching?" after this long without progress on a show that has ended. */
const STALE_DAYS = 60;
/** "Paused" hides the prompt for this long. */
const SNOOZE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SNOOZE_KEY = "aftercredits.stillWatchingSnoozed";
const RECOMMENDATION_COUNT = 12;
const FORMAT_CHIP: Record<TitleKind, string> = { movie: "Movies", series: "Series", anime: "Anime" };

const FEEDBACK_TOAST: Record<Feedback, string> = {
  more_like_this: "Got it: more like this",
  less_like_this: "Got it: less like this",
  not_interested: "We won't suggest that again",
};

// TODO: there's no "paused" status yet, so Paused only hides the prompt on this device.
function readSnoozes(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

interface Loaded {
  username: string;
  formats: TitleKind[];
  log: WatchEntry[];
  series: Map<string, SeriesInfo>;
  /** Shows whose "Mark as finished?" prompt has been answered. */
  finishDismissed: Set<string>;
  /** When the data was loaded (used for "today" and staleness, outside render). */
  loadedAt: number;
}

export default function Dashboard() {
  const { openLogPanel, logVersion, bumpLogVersion } = useLogPanel();
  const { showToast } = useToast();
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [snoozes, setSnoozes] = useState(readSnoozes);
  const { ids: watchlistIds } = useWatchlist();
  const [recs, setRecs] = useState<{ engineVersion: string; items: Recommendation[] } | null>(null);
  const [recsError, setRecsError] = useState("");
  /** null = "All": the balanced mix across the user's formats. */
  const [recFormat, setRecFormat] = useState<TitleKind | null>(null);
  /** Bumped to refetch recommendations (Retry, feedback). */
  const [recsKey, setRecsKey] = useState(0);
  /** Fades the row while it refreshes after feedback. */
  const [refreshing, setRefreshing] = useState(false);
  /** Impressions shown on this visit, by title id. id -1 = still being saved. */
  const impressions = useRef(new Map<string, Impression>());

  // Recommendations: on mount, after every log change, and after feedback/Retry.
  // The backend recomputes as soon as the log changes and caches for 10 minutes otherwise.
  useEffect(() => {
    const controller = new AbortController();
    fetchRecommendations(RECOMMENDATION_COUNT, recFormat, controller.signal)
      .then((result) => {
        setRecs(result);
        setRecsError("");
      })
      .catch((err) => {
        if (!isAbortError(err)) setRecsError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [logVersion, recsKey, recFormat]);

  // Log an impression for each recommendation the first time it's shown on this visit.
  useEffect(() => {
    if (!recs) return;
    const fresh = recs.items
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
    logImpressions(fresh, recs.engineVersion)
      .then((saved) => saved.forEach((imp) => impressions.current.set(imp.titleId, imp)))
      .catch((err) => {
        // Analytics only: never get in the user's way.
        console.warn("Couldn't log impressions:", errorMessage(err));
        fresh.forEach((item) => impressions.current.delete(item.titleId));
      });
  }, [recs]);

  const recordOutcome = useCallback((titleId: string, outcome: ImpressionOutcome) => {
    const imp = impressions.current.get(titleId);
    if (!imp || imp.id < 0 || imp.outcome === outcome) return;
    if (imp.outcome && OUTCOME_STRENGTH[imp.outcome] > OUTCOME_STRENGTH[outcome]) return;
    imp.outcome = outcome;
    setImpressionOutcome(imp.id, outcome).catch((err) =>
      console.warn("Couldn't update impression:", errorMessage(err)),
    );
  }, []);

  // Logged (with or without an opinion) after being recommended.
  useEffect(() => {
    if (!data) return;
    for (const { entry } of data.log) {
      const imp = impressions.current.get(entry.titleId);
      if (imp && imp.id > 0 && new Date(entry.createdAt) > new Date(imp.shownAt)) {
        recordOutcome(entry.titleId, entry.opinion ?? "logged");
      }
    }
  }, [data, recordOutcome]);

  // Added to the watchlist after being recommended.
  useEffect(() => {
    for (const id of watchlistIds) recordOutcome(id, "watchlisted");
  }, [watchlistIds, recordOutcome]);

  /** Bumped when the background TMDB refresh brings new episode data. */
  const [seriesVersion, setSeriesVersion] = useState(0);

  // Loads on mount and quietly reloads whenever the log changes (saves, +1 ep, undo).
  // Series info comes from the cache here; the refresh below runs in the background.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [profile, log, finishDismissed] = await Promise.all([
        getProfile(),
        getWatchLog(),
        getDismissedPrompts("finish").catch(() => new Set<string>()),
      ]);
      const watchingIds = log.filter((w) => w.entry.status === "watching").map((w) => w.title.id);
      const series = await readSeriesInfo(watchingIds).catch(() => new Map<string, SeriesInfo>());
      return { username: profile.username, formats: profile.formats, log, series, finishDismissed, loadedAt: Date.now() };
    })()
      .then((loaded) => {
        if (cancelled) return;
        setData(loaded);
        setLoadError("");
      })
      .catch((err) => !cancelled && setLoadError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [logVersion, seriesVersion]);

  // Once per visit: refresh TMDB episode data for the shows being watched (older than
  // 12 hours) without blocking the page, then reload if anything changed.
  useEffect(() => {
    let cancelled = false;
    refreshFollowedSeries()
      .then((refreshed) => !cancelled && refreshed.length > 0 && setSeriesVersion((v) => v + 1))
      .catch((err) => console.warn("Couldn't refresh episode data", err));
    return () => {
      cancelled = true;
    };
  }, []);

  const formats = data?.formats ?? ALL_FORMATS;
  const log = data?.log ?? [];
  const watchingAll = log.filter((w) => w.entry.status === "watching" && formats.includes(w.title.kind));
  const caughtUp = ({ title, entry }: WatchEntry) =>
    isSeriesTitle(title) && isCaughtUp(entry, data?.series.get(title.id));
  // Continue watching: movies being watched, and shows that aren't done: episodes left
  // to watch, or caught up mid-season with more episodes still to air. Shows waiting
  // for a new season are hidden and come back (at the top, with a badge) once it airs.
  const waitingForNewSeason = (w: WatchEntry) => caughtUp(w) && !seasonStillAiring(w.entry, data?.series.get(w.title.id));
  const watching = watchingAll
    .filter((w) => !waitingForNewSeason(w))
    .map((w) => ({ ...w, fresh: isSeriesTitle(w.title) ? newSinceCaughtUp(w.entry, data?.series.get(w.title.id)) : null }))
    .sort((a, b) => Number(Boolean(b.fresh)) - Number(Boolean(a.fresh)));
  // Caught up on a show that has ended: ask once whether it's finished.
  const finishPrompts = watchingAll.filter((w) => {
    const status = data?.series.get(w.title.id)?.seriesStatus;
    return caughtUp(w) && (status === "ended" || status === "canceled") && !data?.finishDismissed.has(w.title.id);
  });
  const stillWatching = watching.filter(({ title, entry }) => {
    const info = data?.series.get(title.id);
    if (!data || !isSeriesTitle(title) || info?.isAiring !== false) return false;
    const stale = data.loadedAt - new Date(entry.createdAt).getTime() > STALE_DAYS * DAY_MS;
    const snoozedUntil = snoozes[title.id] ?? 0;
    return stale && snoozedUntil < data.loadedAt;
  });

  async function giveFeedback(rec: Recommendation, feedback: Feedback) {
    setRefreshing(true);
    try {
      await saveFeedback(rec.title.id, feedback);
      if (feedback === "not_interested") {
        recordOutcome(rec.title.id, "dismissed");
        setRecs((r) => r && { ...r, items: r.items.filter((i) => i.title.id !== rec.title.id) });
      }
      showToast({ message: FEEDBACK_TOAST[feedback] });
      setRecsKey((k) => k + 1);
    } catch (err) {
      setRefreshing(false);
      showToast({ message: `Couldn't save: ${errorMessage(err)}` });
    }
  }

  function retryRecommendations() {
    setRecs(null);
    setRecsError("");
    setRecsKey((k) => k + 1);
  }

  /** Saves progress: an exact episode, "caught_up" (no exact episode known), or null to
   * re-save the current position ("Still watching? Yes"). */
  async function saveProgress(
    item: WatchEntry,
    changes: { season: number; episode: number } | "caught_up" | null,
    message: string,
  ) {
    const { title, entry } = item;
    const info = data?.series.get(title.id);
    const exact = changes === "caught_up" ? null : changes;
    setBusyId(title.id);
    try {
      const saved = await insertLogEntry({
        titleId: title.id,
        status: "watching",
        opinion: entry.opinion,
        seasonNumber: changes === "caught_up" ? null : exact ? exact.season : entry.seasonNumber,
        episodeNumber: changes === "caught_up" ? null : exact ? exact.episode : entry.episodeNumber,
        progressBucket:
          changes === "caught_up" ? "caught_up" : exact ? (isCaughtUpAt(exact, info) ? "caught_up" : null) : entry.progressBucket,
        watchedWhen: null,
        isRewatch: false,
        dropPoint: null,
        reasons: entry.reasons,
        note: null,
      });
      bumpLogVersion();
      showToast({
        message,
        action: {
          label: "Undo",
          onClick: () => {
            deleteLogEntry(saved.id)
              .then(bumpLogVersion)
              .catch((err) => showToast({ message: `Couldn't undo: ${errorMessage(err)}` }));
          },
        },
      });
    } catch (err) {
      showToast({ message: `Couldn't save: ${errorMessage(err)}` });
    } finally {
      setBusyId(null);
    }
  }

  /** "I've seen everything that's aired": saves the latest aired episode as their
   * position (or "Caught up" if we don't know it yet), so the show leaves the dashboard
   * until something new airs. */
  function markCaughtUp(item: WatchEntry) {
    const info = data?.series.get(item.title.id);
    const last =
      info?.lastAiredSeason != null && info.lastAiredEpisode != null
        ? { season: info.lastAiredSeason, episode: info.lastAiredEpisode }
        : null;
    void saveProgress(item, last ?? "caught_up", `Caught up on ${item.title.name}`);
  }

  function plusOneEpisode(item: WatchEntry) {
    const current = exactEpisode(item.entry);
    if (!current) {
      openLogPanel(item.title, { initialChoice: "watching" });
      return;
    }
    const next = nextEpisode(current, data?.series.get(item.title.id));
    if (next) void saveProgress(item, next, `Saved · S${next.season} E${next.episode}`);
  }

  function answerFinishPrompt(item: WatchEntry, finished: boolean) {
    const titleId = item.title.id;
    setData((d) => d && { ...d, finishDismissed: new Set(d.finishDismissed).add(titleId) });
    dismissPrompt(titleId, "finish").catch((err) => console.warn("Couldn't save prompt answer", err));
    if (finished) openLogPanel(item.title, { initialChoice: "finished" });
  }

  function snooze(titleId: string) {
    const next = { ...snoozes, [titleId]: Date.now() + SNOOZE_DAYS * DAY_MS };
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(next));
    setSnoozes(next);
  }

  return (
    <>
      <Navbar variant="app" />
      <main className="dashboard container">
        <header className="dash-header">
          <div>
            <h1 className="dash-title">Welcome back{data?.username && `, ${data.username}`}</h1>
            {data && (
              <p className="muted">
                {log.length < LEARNING_THRESHOLD
                  ? `Still learning your taste · ${log.length} logged`
                  : `${log.length} logged`}
              </p>
            )}
          </div>
        </header>

        {!data && !loadError ? (
          <p className="muted page-status">Loading your dashboard…</p>
        ) : loadError && !data ? (
          <p className="form-error dash-alert" role="alert">Couldn't load your dashboard: {loadError}</p>
        ) : (
          <>
            <section className="dash-section">
              <h2 className="section-title">
                <Sparkles size={20} className="section-icon" /> For you
              </h2>
              {formats.length > 1 && (
                <div className="filters rec-filters" role="group" aria-label="Show recommendations for">
                  {[null, ...formats].map((value) => (
                    <button
                      key={value ?? "all"}
                      type="button"
                      className={`chip${recFormat === value ? " chip-active" : ""}`}
                      aria-pressed={recFormat === value}
                      onClick={() => {
                        if (value === recFormat) return;
                        setRecs(null);
                        setRecsError("");
                        setRecFormat(value);
                      }}
                    >
                      {value ? FORMAT_CHIP[value] : "All"}
                    </button>
                  ))}
                </div>
              )}
              {recsError && !recs ? (
                <div className="rec-error" role="alert">
                  <p className="form-error">Couldn't load recommendations: {recsError}</p>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={retryRecommendations}>
                    <RotateCcw size={15} /> Retry
                  </button>
                </div>
              ) : !recs ? (
                <div className="card-row" aria-busy="true" aria-label="Loading recommendations">
                  {Array.from({ length: 6 }, (_, i) => (
                    <RecommendationSkeleton key={i} />
                  ))}
                </div>
              ) : recs.items.length === 0 ? (
                <p className="muted empty">
                  Log a few titles to get recommendations.{" "}
                  <Link to="/onboarding" className="link">Pick some now</Link>
                </p>
              ) : (
                <div className={`card-row rec-row${refreshing ? " is-refreshing" : ""}`}>
                  {recs.items.map((rec) => (
                    <RecommendationCard
                      key={rec.title.id}
                      rec={rec}
                      disabled={refreshing}
                      onFeedback={(r, feedback) => void giveFeedback(r, feedback)}
                      onAlreadySeen={(r) => openLogPanel(r.title, { initialChoice: "finished" })}
                      onInteract={(r) => recordOutcome(r.title.id, "clicked")}
                      onTrailer={(r) => recordOutcome(r.title.id, "trailer")}
                    />
                  ))}
                </div>
              )}
            </section>

            {finishPrompts.length > 0 && (
              <section className="dash-section still-watching" aria-label="Finished?">
                {finishPrompts.map((item) => (
                  <div key={item.title.id} className="still-watching-card">
                    <p>
                      That's the last episode of <strong>{item.title.name}</strong>. Mark as finished?
                    </p>
                    <div className="button-row">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => answerFinishPrompt(item, true)}
                      >
                        <Check size={15} /> Finished
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => answerFinishPrompt(item, false)}>
                        Not yet
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {stillWatching.length > 0 && (
              <section className="dash-section still-watching" aria-label="Still watching?">
                {stillWatching.map((item) => (
                  <div key={item.title.id} className="still-watching-card">
                    <p>
                      Still watching <strong>{item.title.name}</strong>?{" "}
                      <span className="muted">No progress in over {STALE_DAYS} days.</span>
                    </p>
                    <div className="button-row">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busyId === item.title.id}
                        onClick={() => void saveProgress(item, null, `Still watching ${item.title.name}`)}
                      >
                        Yes
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => snooze(item.title.id)}>
                        Paused
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openLogPanel(item.title, { initialChoice: "dropped" })}
                      >
                        Dropped it
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {watching.length > 0 && (
              <section className="dash-section">
                <h2 className="section-title">Continue watching</h2>
                <div className="card-row">
                  {watching.map((item) => {
                    const { title, entry } = item;
                    const series = isSeriesTitle(title);
                    const info = data?.series.get(title.id);
                    const current = exactEpisode(entry);
                    const next = current ? nextEpisode(current, info) : null;
                    const fresh = item.fresh;
                    const upToDate = series && caughtUp(item);
                    const upcoming = upToDate ? nextAirLabel(info) : null;
                    return (
                      <TitleCard
                        key={title.id}
                        title={title}
                        loggable={false}
                        showState={false}
                        badge={
                          fresh ? (
                            <span className="new-episode-badge">{fresh === "season" ? "New season" : "New episode"}</span>
                          ) : undefined
                        }
                      >
                        {series && (
                          <div className="progress">
                            <span className="progress-label">
                              {progressLabel(entry, info)}
                              {upcoming && <span className="progress-next"> · {upcoming}</span>}
                            </span>
                            <div className="progress-bar" aria-hidden="true">
                              <div className="progress-fill" style={{ width: `${progressFraction(entry, info) * 100}%` }} />
                            </div>
                          </div>
                        )}
                        <div className="button-row">
                          {series && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyId === title.id || (current != null && next == null)}
                              onClick={() => plusOneEpisode(item)}
                              title={current && !next ? "You're on the latest episode" : undefined}
                            >
                              <Plus size={15} /> {current ? "1 ep" : "Set episode"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => openLogPanel(title, { initialChoice: "finished" })}
                          >
                            <Check size={15} /> Finished
                          </button>
                          {series && !upToDate && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={busyId === title.id}
                              onClick={() => markCaughtUp(item)}
                              title="I've seen everything that's aired"
                            >
                              <CheckCheck size={15} /> Caught up
                            </button>
                          )}
                        </div>
                      </TitleCard>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
