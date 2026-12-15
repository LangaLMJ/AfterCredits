import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bookmark, Check, CirclePlay, CircleStop, Plus, RotateCcw, X } from "lucide-react";
import OpinionButtons from "./OpinionButtons";
import Poster from "./Poster";
import TrailerButton from "./TrailerButton";
import { errorMessage } from "../lib/db";
import {
  deleteLogEntry,
  getLatestEntry,
  insertLogEntry,
  type DropPoint,
  type LogEntry,
  type ProgressBucket,
  type WatchedWhen,
} from "../lib/log";
import { useLogPanel, type PanelChoice } from "../lib/log-panel-context";
import { BUCKET_LABEL, isCaughtUpAt, refreshSeriesInfo, type SeriesInfo } from "../lib/series";
import { isSeriesTitle } from "../lib/titles";
import { REMOVAL_TOAST_MS, useToast } from "../lib/toast-context";
import { useTitleState } from "../lib/user-title-state";
import { useWatchlist } from "../lib/watchlist-context";
import { KIND_LABEL, type Opinion, type Title } from "../mock/titles";

const NOTE_MAX = 280;

const REASONS = ["Story", "Characters", "Humour", "Mystery", "Action", "Pacing", "Visuals", "Ending", "Acting"];
const DROP_REASONS = ["Too slow", "Lost interest", "Too long", "Not my thing", "Confusing", "Disappointing"];

const WHEN_OPTIONS: { value: WatchedWhen; label: string }[] = [
  { value: "recent", label: "Recently" },
  { value: "this_year", label: "This year" },
  { value: "years_ago", label: "Years ago" },
];

const DROP_OPTIONS: { value: DropPoint; label: string }[] = [
  { value: "early", label: "Early" },
  { value: "partway", label: "Partway" },
  { value: "late", label: "Late" },
];

interface LogPanelProps {
  title: Title;
  initialChoice?: PanelChoice;
  onClose: () => void;
}

/** "Log a title": a modal on desktop, a bottom sheet on mobile. */
export default function LogPanel({ title, initialChoice, onClose }: LogPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { showToast } = useToast();
  const { bumpLogVersion } = useLogPanel();
  const watchlist = useWatchlist();
  const firstLog = useTitleState(title.id).entry === null;
  const isSeries = isSeriesTitle(title);

  const [series, setSeries] = useState<SeriesInfo | null>(null);
  const [prefilling, setPrefilling] = useState(true);
  const [choice, setChoice] = useState<PanelChoice | null>(initialChoice ?? null);
  const [bucket, setBucket] = useState<ProgressBucket | null>(null);
  const [exact, setExact] = useState<{ season: number; episode: number } | null>(null);
  const [watchedWhen, setWatchedWhen] = useState<WatchedWhen | null>(null);
  const [isRewatch, setIsRewatch] = useState(false);
  const [dropPoint, setDropPoint] = useState<DropPoint | null>(null);
  const [opinion, setOpinion] = useState<Opinion | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  // Pre-fill from the latest entry, and refresh series info from TMDB.
  useEffect(() => {
    let cancelled = false;
    if (isSeries) {
      refreshSeriesInfo(title.id)
        .then((info) => !cancelled && setSeries(info))
        .catch((err) => console.warn("Couldn't load series info", err));
    }
    getLatestEntry(title.id)
      .then((latest) => {
        if (cancelled || !latest) return;
        prefill(latest);
      })
      .catch((err) => console.warn("Couldn't load latest entry", err))
      .finally(() => !cancelled && setPrefilling(false));
    return () => {
      cancelled = true;
    };

    function prefill(latest: LogEntry) {
      if (!initialChoice && latest.status && (latest.status !== "watching" || isSeries)) setChoice(latest.status);
      setBucket(latest.progressBucket);
      if (latest.seasonNumber != null && latest.episodeNumber != null) {
        setExact({ season: latest.seasonNumber, episode: latest.episodeNumber });
      }
      setWatchedWhen(latest.watchedWhen);
      setIsRewatch(latest.isRewatch);
      setDropPoint(latest.dropPoint);
      setOpinion(latest.opinion);
      setReasons(latest.reasons);
      if (latest.note) {
        setNote(latest.note);
        setShowNote(true);
      }
    }
  }, [title.id, isSeries, initialChoice]);

  const seasons = series?.seasons ?? [];
  const canSetExact = isSeries && seasons.length > 0;
  const episodesInSeason = exact ? (seasons.find((s) => s.seasonNumber === exact.season)?.episodeCount ?? 0) : 0;

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  async function chooseWantToWatch() {
    setSaving(true);
    setError("");
    try {
      await watchlist.add(title.id);
      onClose();
      showToast({
        message: `Added ${title.name} to your watchlist`,
        action: { label: "Undo", onClick: () => void watchlist.remove(title.id).catch(() => {}) },
      });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  }

  async function save() {
    if (!choice || choice === "want") return;
    setSaving(true);
    setError("");

    const useExact = isSeries && (choice === "watching" || choice === "dropped") ? exact : null;
    let progressBucket: ProgressBucket | null = null;
    if (choice === "watching") {
      progressBucket = useExact ? (isCaughtUpAt(useExact, series ?? undefined) ? "caught_up" : null) : bucket;
    }

    try {
      const saved = await insertLogEntry({
        titleId: title.id,
        status: choice,
        opinion: choice === "dropped" ? null : opinion,
        seasonNumber: useExact?.season ?? null,
        episodeNumber: useExact?.episode ?? null,
        progressBucket,
        watchedWhen: choice === "finished" ? watchedWhen : null,
        isRewatch: choice === "finished" ? isRewatch : false,
        dropPoint: choice === "dropped" && !useExact ? dropPoint : null,
        reasons: choice === "dropped" ? reasons.filter((r) => DROP_REASONS.includes(r)) : reasons.filter((r) => REASONS.includes(r)),
        note: showNote ? note : null,
      });
      bumpLogVersion();
      onClose();
      showToast({
        message: firstLog ? "Logged" : "Saved",
        durationMs: firstLog ? REMOVAL_TOAST_MS : undefined,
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
      setError(errorMessage(err));
      setSaving(false);
    }
  }

  const choices: { value: PanelChoice; label: string; icon: ReactNode }[] = [
    ...(isSeries ? [{ value: "watching" as const, label: "Watching", icon: <CirclePlay size={22} /> }] : []),
    { value: "finished", label: "Finished", icon: <Check size={22} /> },
    { value: "dropped", label: "Dropped", icon: <CircleStop size={22} /> },
    { value: "want", label: "Want to watch", icon: <Bookmark size={22} /> },
  ];

  const bucketOptions = (Object.keys(BUCKET_LABEL) as ProgressBucket[]).filter(
    (b) => b !== "caught_up" || series?.isAiring,
  );

  const exactPicker = canSetExact && (
    <div className="exact-episode">
      <label>
        <span>Season</span>
        <select
          className="select"
          value={exact?.season ?? ""}
          onChange={(e) => setExact({ season: Number(e.target.value), episode: 1 })}
        >
          {seasons.map((s) => (
            <option key={s.seasonNumber} value={s.seasonNumber}>Season {s.seasonNumber}</option>
          ))}
        </select>
      </label>
      <label>
        <span>Episode</span>
        <select
          className="select"
          value={exact?.episode ?? ""}
          onChange={(e) => exact && setExact({ ...exact, episode: Number(e.target.value) })}
        >
          {Array.from({ length: episodesInSeason }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>Episode {n}</option>
          ))}
        </select>
      </label>
      <button type="button" className="link-button" onClick={() => setExact(null)}>Clear</button>
    </div>
  );

  const reasonChips = (options: string[], heading: string) => (
    <fieldset className="panel-field">
      <legend>{heading} <span className="muted">(optional)</span></legend>
      <div className="toggle-list">
        {options.map((r) => (
          <button
            key={r}
            type="button"
            className={`chip chip-toggle${reasons.includes(r) ? " chip-active" : ""}`}
            aria-pressed={reasons.includes(r)}
            onClick={() => setReasons((list) => toggle(list, r))}
          >
            {r}
          </button>
        ))}
        {!showNote && (
          <button type="button" className="chip chip-toggle" onClick={() => setShowNote(true)}>
            <Plus size={14} /> Note
          </button>
        )}
      </div>
      {showNote && (
        <div className="note-field">
          <textarea
            className="textarea"
            aria-label="Note"
            maxLength={NOTE_MAX}
            rows={3}
            value={note}
            placeholder="Anything you want to remember?"
            onChange={(e) => setNote(e.target.value)}
          />
          <span className="muted small">{note.length}/{NOTE_MAX}</span>
        </div>
      )}
    </fieldset>
  );

  return (
    <dialog
      ref={dialogRef}
      className="log-panel"
      onClose={onClose}
      // Clicking the dimmed backdrop (the dialog element itself, outside its content) closes it.
      onClick={(e) => e.target === e.currentTarget && !saving && onClose()}
      aria-labelledby="log-panel-title"
    >
      <header className="log-panel-header">
        <Poster title={title} className="poster-thumb log-panel-poster" />
        <div className="log-panel-info">
          <h2 id="log-panel-title" className="log-panel-title">{title.name}</h2>
          <p className="search-result-meta">
            <span className="type-badge type-badge-inline">{KIND_LABEL[title.kind]}</span>
            {title.year && <span>{title.year}</span>}
            {series?.numberOfSeasons != null && (
              <span>
                {series.numberOfSeasons} {series.numberOfSeasons === 1 ? "season" : "seasons"}
                {series.isAiring != null && ` · ${series.isAiring ? "Airing" : "Ended"}`}
              </span>
            )}
          </p>
        </div>
        <TrailerButton title={title} variant="compact" />
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={18} />
        </button>
      </header>

      <div className="log-panel-body">
        <fieldset className="panel-field">
          <legend>Where are you with this?</legend>
          <div className={`choice-grid choice-grid-${choices.length}`}>
            {choices.map(({ value, label, icon }) => (
              <button
                key={value}
                type="button"
                className={`choice-button${choice === value ? " choice-active" : ""}`}
                aria-pressed={choice === value}
                disabled={saving}
                onClick={() => (value === "want" ? chooseWantToWatch() : setChoice(value))}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
          {prefilling && <p className="muted small">Checking your log…</p>}
        </fieldset>

        {choice === "watching" && (
          <>
            <fieldset className="panel-field">
              <legend>How far in?</legend>
              {exact && canSetExact ? (
                exactPicker
              ) : (
                <>
                  <div className="toggle-list">
                    {bucketOptions.map((b) => (
                      <button
                        key={b}
                        type="button"
                        className={`chip chip-toggle${bucket === b ? " chip-active" : ""}`}
                        aria-pressed={bucket === b}
                        onClick={() => setBucket(bucket === b ? null : b)}
                      >
                        {BUCKET_LABEL[b]}
                      </button>
                    ))}
                  </div>
                  {canSetExact && (
                    <button type="button" className="link-button" onClick={() => setExact({ season: seasons[0].seasonNumber, episode: 1 })}>
                      Set exact episode
                    </button>
                  )}
                </>
              )}
            </fieldset>
            <fieldset className="panel-field">
              <legend>So far? <span className="muted">(optional)</span></legend>
              <OpinionButtons value={opinion} onChange={setOpinion} label="So far?" />
            </fieldset>
            {reasonChips(REASONS, "What stands out?")}
          </>
        )}

        {choice === "finished" && (
          <>
            <fieldset className="panel-field">
              <legend>When?</legend>
              <div className="toggle-list">
                {WHEN_OPTIONS.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    className={`chip chip-toggle${watchedWhen === value ? " chip-active" : ""}`}
                    aria-pressed={watchedWhen === value}
                    onClick={() => setWatchedWhen(watchedWhen === value ? null : value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="switch">
                <input type="checkbox" checked={isRewatch} onChange={(e) => setIsRewatch(e.target.checked)} />
                <span className="switch-track" aria-hidden="true" />
                <RotateCcw size={15} /> Rewatch
              </label>
            </fieldset>
            <fieldset className="panel-field">
              <legend>Rating <span className="muted">(optional)</span></legend>
              <OpinionButtons value={opinion} onChange={setOpinion} label="Rating" />
            </fieldset>
            {reasonChips(REASONS, "What stood out?")}
          </>
        )}

        {choice === "dropped" && (
          <>
            <fieldset className="panel-field">
              <legend>About where?</legend>
              {exact && canSetExact ? (
                exactPicker
              ) : (
                <>
                  <div className="toggle-list">
                    {DROP_OPTIONS.map(({ value, label }) => (
                      <button
                        key={value}
                        type="button"
                        className={`chip chip-toggle${dropPoint === value ? " chip-active" : ""}`}
                        aria-pressed={dropPoint === value}
                        onClick={() => setDropPoint(dropPoint === value ? null : value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {canSetExact && (
                    <button type="button" className="link-button" onClick={() => setExact({ season: seasons[0].seasonNumber, episode: 1 })}>
                      Set exact episode
                    </button>
                  )}
                </>
              )}
            </fieldset>
            {reasonChips(DROP_REASONS, "Why?")}
          </>
        )}

        {error && <p className="form-error" role="alert">Couldn't save: {error}</p>}
      </div>

      {choice && choice !== "want" && (
        <footer className="log-panel-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </footer>
      )}
    </dialog>
  );
}
