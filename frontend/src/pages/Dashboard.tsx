import { useEffect, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { Check, CheckCheck, Plus, RotateCcw, Shuffle, Sparkles } from "lucide-react";
import ComingUpRow from "../components/ComingUpRow";
import FormatChips from "../components/FormatChips";
import JustWatchCredit from "../components/JustWatchCredit";
import Navbar from "../components/Navbar";
import RecommendationCard, { RecommendationSkeleton } from "../components/RecommendationCard";
import ScrollRow from "../components/ScrollRow";
import StartFreshCard from "../components/StartFreshCard";
import TitleCard from "../components/TitleCard";
import TmdbAttribution from "../components/TmdbAttribution";
import WatchTonight from "../components/WatchTonight";
import { ALL_FORMATS, MIN_PICKS, errorMessage, getProfile } from "../lib/db";
import { countLoggedSince, deleteLogEntry, getWatchLog, insertLogEntry, type WatchEntry } from "../lib/log";
import { useLogPanel } from "../lib/log-panel-context";
import { useNotifications } from "../lib/notifications-context";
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
  seasonStillAiring,
  type SeriesInfo,
} from "../lib/series";
import { useRecommendationRow } from "../lib/recommendation-row";
import { isSeriesTitle } from "../lib/titles";
import { useToast } from "../lib/toast-context";
import type { TitleKind } from "../mock/titles";

/** Once someone has logged this many titles we stop saying we're still learning. */
const LEARNING_THRESHOLD = 20;
/** Ask "Still watching?" after this long without progress on a show that has ended. */
const STALE_DAYS = 60;
/** "Paused" hides the prompt for this long. */
const SNOOZE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SNOOZE_KEY = "aftercredits.stillWatchingSnoozed";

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
  /** Taste was reset and there's little to learn from yet. */
  startFresh: boolean;
  /** When the data was loaded (used for "today" and staleness, outside render). */
  loadedAt: number;
}

export default function Dashboard() {
  const { openLogPanel, logVersion, bumpLogVersion } = useLogPanel();
  const { showToast } = useToast();
  const { titlesVersion } = useNotifications();
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [snoozes, setSnoozes] = useState(readSnoozes);
  const recs = useRecommendationRow(data?.log);

  // Loads on mount and quietly reloads whenever the log changes (saves, +1 ep, undo).
  // Series info comes from the cache here; NotificationsProvider refreshes it in the
  // background and bumps titlesVersion if anything changed.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [profile, log, finishDismissed] = await Promise.all([
        getProfile(),
        getWatchLog(),
        getDismissedPrompts("finish").catch(() => new Set<string>()),
      ]);
      const { tasteResetAt } = profile;
      const startFresh = tasteResetAt !== null && (await countLoggedSince(tasteResetAt)) < MIN_PICKS;
      const watchingIds = log.filter((w) => w.entry.status === "watching").map((w) => w.title.id);
      const series = await readSeriesInfo(watchingIds).catch(() => new Map<string, SeriesInfo>());
      return {
        username: profile.username,
        formats: profile.formats,
        log,
        series,
        finishDismissed,
        startFresh,
        loadedAt: Date.now(),
      };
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
  }, [logVersion, titlesVersion]);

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

  /** "Try a format": to the format chips, with the selected one focused. */
  function focusFormats(e: MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    const chips = document.getElementById("for-you-formats");
    chips?.scrollIntoView({ block: "center", behavior: "smooth" });
    chips?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus({ preventScroll: true });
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
            {data?.startFresh && <StartFreshCard />}

            <section className="dash-section">
              <h2 className="section-title">
                <Sparkles size={20} className="section-icon" /> For you
              </h2>
              {formats.length > 1 && (
                <div id="for-you-formats">
                  <FormatChips
                    formats={formats}
                    value={recs.format}
                    onChange={recs.changeFormat}
                    label="Show recommendations for"
                  />
                </div>
              )}
              {recs.error && !recs.items ? (
                <div className="rec-error" role="alert">
                  <p className="form-error">Couldn't load recommendations: {recs.error}</p>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={recs.retry}>
                    <RotateCcw size={15} /> Retry
                  </button>
                </div>
              ) : !recs.items ? (
                <div className="card-grid" aria-busy="true" aria-label="Loading recommendations">
                  {Array.from({ length: 12 }, (_, i) => (
                    <RecommendationSkeleton key={i} />
                  ))}
                </div>
              ) : recs.items.length === 0 ? (
                <p className="muted empty">
                  Log a few titles to get recommendations.{" "}
                  {!data?.startFresh && <Link to="/onboarding" className="link">Pick some now</Link>}
                </p>
              ) : (
                <>
                  <div
                    key={recs.setNumber}
                    ref={recs.rowRef}
                    className={`card-grid rec-row${recs.setNumber > 0 ? " rec-set-enter" : ""}${
                      recs.refreshing || recs.changingSet ? " is-refreshing" : ""
                    }`}
                    aria-busy={recs.changingSet}
                  >
                    {recs.items.map((rec) => (
                      <RecommendationCard
                        key={rec.title.id}
                        rec={rec}
                        exit={recs.exits.get(rec.title.id)}
                        disabled={recs.refreshing}
                        onFeedback={(r, feedback) => void recs.giveFeedback(r.title.id, feedback)}
                        onAlreadySeen={(r) => openLogPanel(r.title, { initialChoice: "finished" })}
                        onInteract={(r) => recs.recordOutcome(r.title.id, "clicked")}
                        onTrailer={(r) => {
                          recs.openTrailer(r.title.id);
                          recs.recordOutcome(r.title.id, "trailer");
                        }}
                        onTrailerClose={(r) => recs.closeTrailer(r.title.id)}
                        onWatchlistAdd={(r) => recs.showAddedToast(r.title.id)}
                      />
                    ))}
                  </div>
                  <JustWatchCredit titleIds={recs.items.map((r) => r.title.id)} />
                  <div className="rec-more">
                    {recs.refreshesLeft > 0 ? (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={recs.changingSet || recs.refreshing}
                        onClick={recs.showDifferentPicks}
                      >
                        <Shuffle size={16} /> {recs.changingSet ? "Finding new picks…" : "Show me different picks"}
                      </button>
                    ) : (
                      <p className="muted">
                        Not feeling it?{" "}
                        {formats.length > 1 ? (
                          <a href="#for-you-formats" className="link" onClick={focusFormats}>
                            Try a format or a mood
                          </a>
                        ) : (
                          "Try a format or a mood."
                        )}
                      </p>
                    )}
                  </div>
                </>
              )}
            </section>

            <WatchTonight />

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
              <ScrollRow
                title="Continue watching"
                footer={<JustWatchCredit titleIds={watching.map((w) => w.title.id)} />}
              >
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
              </ScrollRow>
            )}

            <ComingUpRow formats={formats} />
          </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
