import { useEffect, useState, type ReactNode } from "react";
import { Heart, Meh, Pencil, ThumbsDown, ThumbsUp } from "lucide-react";
import Navbar from "../components/Navbar";
import TitleCard from "../components/TitleCard";
import JustWatchCredit from "../components/JustWatchCredit";
import TmdbAttribution from "../components/TmdbAttribution";
import { errorMessage } from "../lib/db";
import { getWatchLog, type WatchEntry } from "../lib/log";
import { useLogPanel } from "../lib/log-panel-context";
import { BUCKET_LABEL, formatAirDate, isCaughtUp, loadSeriesInfo, type SeriesInfo } from "../lib/series";
import { isSeriesTitle } from "../lib/titles";
import type { Opinion, TitleKind } from "../mock/titles";

type StatusFilter = "all" | "watching" | "caught_up" | "finished" | "dropped" | "onboarding";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "watching", label: "Watching" },
  { value: "caught_up", label: "Caught up" },
  { value: "finished", label: "Finished" },
  { value: "dropped", label: "Dropped" },
  { value: "onboarding", label: "Onboarding picks" },
];

const FORMAT_FILTERS: { value: "all" | TitleKind; label: string }[] = [
  { value: "all", label: "All formats" },
  { value: "movie", label: "Movies" },
  { value: "series", label: "Series" },
  { value: "anime", label: "Anime" },
];

const OPINION_LABEL: Record<Opinion, { label: string; icon: ReactNode }> = {
  disliked: { label: "Not for me", icon: <ThumbsDown size={14} /> },
  neutral: { label: "It's OK", icon: <Meh size={14} /> },
  liked: { label: "Liked", icon: <ThumbsUp size={14} /> },
  loved: { label: "Loved", icon: <Heart size={14} /> },
};

/** "Watching · S2 E5", "Finished · Rewatch", "Dropped · Partway", "Picked during onboarding". */
function statusText({ entry }: WatchEntry): string {
  switch (entry.status) {
    case "watching":
      if (entry.seasonNumber != null && entry.episodeNumber != null) {
        return `Watching · S${entry.seasonNumber} E${entry.episodeNumber}`;
      }
      return entry.progressBucket ? `Watching · ${BUCKET_LABEL[entry.progressBucket]}` : "Watching";
    case "finished":
      return entry.isRewatch ? "Finished · Rewatch" : "Finished";
    case "dropped": {
      const where =
        entry.seasonNumber != null && entry.episodeNumber != null
          ? `S${entry.seasonNumber} E${entry.episodeNumber}`
          : entry.dropPoint
            ? entry.dropPoint === "early" ? "Early" : entry.dropPoint === "late" ? "Late" : "Partway"
            : "";
      return where ? `Dropped · ${where}` : "Dropped";
    }
    default:
      return entry.source === "onboarding" ? "Picked during onboarding" : "Logged";
  }
}

/** A series/anime being watched where the user has seen everything aired so far. */
function isCaughtUpItem({ title, entry }: WatchEntry, series: Map<string, SeriesInfo>): boolean {
  return entry.status === "watching" && isSeriesTitle(title) && isCaughtUp(entry, series.get(title.id));
}

function matchesStatus(item: WatchEntry, filter: StatusFilter, series: Map<string, SeriesInfo>): boolean {
  const { entry } = item;
  if (filter === "all") return true;
  if (filter === "onboarding") return entry.status === null;
  if (filter === "caught_up") return isCaughtUpItem(item, series);
  return entry.status === filter;
}

/** "Next episode: Fri 19 Dec", "Waiting for new season" or "Series ended". */
function nextUpText(info: SeriesInfo | undefined): string {
  if (info?.nextEpisodeDate) return `Next episode: ${formatAirDate(info.nextEpisodeDate)}`;
  if (info?.seriesStatus === "ended" || info?.seriesStatus === "canceled") return "Series ended";
  return "Waiting for new season";
}

export default function MyLog() {
  const { openLogPanel, logVersion } = useLogPanel();
  const [log, setLog] = useState<WatchEntry[] | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [format, setFormat] = useState<"all" | TitleKind>("all");
  const [series, setSeries] = useState<Map<string, SeriesInfo>>(new Map());

  // Reload whenever something is logged, changed or undone.
  useEffect(() => {
    let cancelled = false;
    getWatchLog()
      .then(async (entries) => {
        if (cancelled) return;
        setLog(entries);
        setError("");
        // Episode data for shows being watched (for "Caught up"); refreshed if stale.
        const watchingIds = entries.filter((w) => w.entry.status === "watching").map((w) => w.title.id);
        const info = await loadSeriesInfo(watchingIds).catch(() => new Map<string, SeriesInfo>());
        if (!cancelled) setSeries(info);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [logVersion]);

  const visible = (log ?? []).filter(
    (item) => matchesStatus(item, status, series) && (format === "all" || item.title.kind === format),
  );

  return (
    <>
      <Navbar variant="app" />
      <main className="dashboard container">
        <header className="dash-header">
          <div>
            <h1 className="dash-title">My log</h1>
            {log && <p className="muted">{log.length} {log.length === 1 ? "title" : "titles"}</p>}
          </div>
        </header>

        {!log && !error ? (
          <p className="muted page-status">Loading your log…</p>
        ) : error && !log ? (
          <p className="form-error" role="alert">Couldn't load your log: {error}</p>
        ) : log && log.length === 0 ? (
          <p className="placeholder-box">
            Nothing logged yet. Search for a title in the bar above and press “+” to log it.
          </p>
        ) : (
          <>
            <div className="log-filters">
              <div className="filters" role="group" aria-label="Filter by status">
                {STATUS_FILTERS.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    className={`chip${status === value ? " chip-active" : ""}`}
                    aria-pressed={status === value}
                    onClick={() => setStatus(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="filters" role="group" aria-label="Filter by format">
                {FORMAT_FILTERS.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    className={`chip${format === value ? " chip-active" : ""}`}
                    aria-pressed={format === value}
                    onClick={() => setFormat(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {visible.length === 0 ? (
              <p className="muted empty">Nothing matches these filters.</p>
            ) : (
              <div className="card-grid">
                {visible.map((item) => {
                  const { title, entry } = item;
                  const opinion = entry.opinion ? OPINION_LABEL[entry.opinion] : null;
                  return (
                    <TitleCard key={title.id} title={title} loggable={false} showState={false}>
                      <p className="log-status">
                        {isCaughtUpItem(item, series) ? "Watching · Caught up" : statusText(item)}
                      </p>
                      {isCaughtUpItem(item, series) && (
                        <p className="next-up muted">{nextUpText(series.get(title.id))}</p>
                      )}
                      {opinion && (
                        <p className={`log-opinion log-opinion-${entry.opinion}`}>
                          {opinion.icon} {opinion.label}
                        </p>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openLogPanel(title)}
                      >
                        <Pencil size={15} /> Update
                      </button>
                    </TitleCard>
                  );
                })}
              </div>
            )}
            {visible.length > 0 && <JustWatchCredit titleIds={visible.map((item) => item.title.id)} />}
          </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
