import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Check, Clapperboard, Eye, Heart, Plus, Sparkles, Star, ThumbsDown } from "lucide-react";
import Navbar from "../components/Navbar";
import TitleCard from "../components/TitleCard";
import TmdbAttribution from "../components/TmdbAttribution";
import { ALL_FORMATS, errorMessage, getProfile, getWatchLog, setRating as saveRating } from "../lib/db";
import {
  MIN_LOGGED_FOR_RECS,
  MOCK_RECOMMENDATIONS,
  MOCK_UPCOMING,
  type TitleKind,
  type WatchEntry,
  type WatchStatus,
} from "../mock/titles";

type KindFilter = "all" | TitleKind;

const PLURAL_LABEL: Record<TitleKind, string> = { movie: "Movies", series: "Series", anime: "Anime" };

const STATUS_LABEL: Record<WatchStatus, string> = {
  watching: "Watching",
  finished: "Finished",
  dropped: "Dropped",
};

const RATINGS = Array.from({ length: 10 }, (_, i) => i + 1);

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function Dashboard() {
  const [username, setUsername] = useState("");
  // Only show titles in the formats the user chose during onboarding.
  const [formats, setFormats] = useState<TitleKind[]>(ALL_FORMATS);
  const [log, setLog] = useState<WatchEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([getProfile(), getWatchLog()])
      .then(([profile, entries]) => {
        if (cancelled) return;
        setUsername(profile.username);
        setFormats(profile.formats);
        setLog(entries.filter((e) => profile.formats.includes(e.title.kind)));
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [added, setAdded] = useState<Set<string>>(new Set());

  const stats = useMemo(() => {
    const rated = log.filter((e) => e.rating !== undefined);
    const avg = rated.length ? rated.reduce((sum, e) => sum + e.rating!, 0) / rated.length : 0;
    return {
      logged: log.length,
      watching: log.filter((e) => e.status === "watching").length,
      finished: log.filter((e) => e.status === "finished").length,
      avgRating: rated.length ? avg.toFixed(1) : "—",
    };
  }, [log]);

  const watching = log.filter((e) => e.status === "watching");
  const recommendations = MOCK_RECOMMENDATIONS.filter((r) => formats.includes(r.title.kind));
  const upcoming = MOCK_UPCOMING.filter((u) => formats.includes(u.title.kind));
  const filters: { value: KindFilter; label: string }[] = [
    { value: "all", label: "All" },
    ...formats.map((f) => ({ value: f, label: PLURAL_LABEL[f] })),
  ];
  const filteredLog = log.filter((e) => filter === "all" || e.title.kind === filter);

  async function setRating(id: string, rating: number | undefined) {
    const previous = log.find((e) => e.title.id === id)?.rating;
    const apply = (value: number | undefined) =>
      setLog((entries) => entries.map((e) => (e.title.id === id ? { ...e, rating: value } : e)));
    apply(rating); // update straight away, undo if saving fails
    setSaveError("");
    try {
      await saveRating(id, rating);
    } catch (err) {
      apply(previous);
      setSaveError(`Couldn't save your rating: ${errorMessage(err)}`);
    }
  }

  // TODO: save "Add to list" to the database (needs a watchlist status or table).
  function toggleAdded(id: string) {
    setAdded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <>
      <Navbar variant="app" />
      <main className="dashboard container">
        <header className="dash-header">
          <div>
            <h1 className="dash-title">Welcome back{username && `, ${username}`}</h1>
            <p className="muted">Here's what you're watching and what we think you'll like next.</p>
          </div>
        </header>

        {saveError && <p className="form-error dash-alert" role="alert">{saveError}</p>}

        {loading ? (
          <p className="muted page-status">Loading your dashboard…</p>
        ) : loadError ? (
          <p className="form-error dash-alert" role="alert">Couldn't load your dashboard: {loadError}</p>
        ) : (
        <>

        <section className="stats" aria-label="Your stats">
          <Stat icon={<Clapperboard size={20} />} label="Titles logged" value={stats.logged} />
          <Stat icon={<Eye size={20} />} label="Watching now" value={stats.watching} />
          <Stat icon={<Check size={20} />} label="Finished" value={stats.finished} />
          <Stat icon={<Star size={20} />} label="Average rating" value={stats.avgRating} />
        </section>

        {watching.length > 0 && (
          <section className="dash-section">
            <h2 className="section-title">Continue watching</h2>
            <div className="card-grid">
              {watching.map(({ title, progress }) => (
                <TitleCard key={title.id} title={title}>
                  {progress && (
                    <div className="progress">
                      <div className="progress-bar">
                        <div
                          className="progress-fill"
                          style={{ width: `${(progress.watched / progress.total) * 100}%` }}
                        />
                      </div>
                      <span className="progress-label">
                        Episode {progress.watched} of {progress.total}
                      </span>
                    </div>
                  )}
                </TitleCard>
              ))}
            </div>
          </section>
        )}

        <section className="dash-section">
          <h2 className="section-title">
            <Sparkles size={20} className="section-icon" /> Recommended for you
          </h2>
          {log.length < MIN_LOGGED_FOR_RECS ? (
            <p className="muted empty">
              Log {MIN_LOGGED_FOR_RECS - log.length} more {MIN_LOGGED_FOR_RECS - log.length === 1 ? "title" : "titles"} and
              we'll start recommending. <Link to="/onboarding" className="link">Pick some now</Link>
            </p>
          ) : recommendations.length === 0 ? (
            <p className="muted empty">No recommendations yet. Check back soon.</p>
          ) : (
          <div className="card-grid">
            {recommendations.map(({ title, reason }) => {
              const isAdded = added.has(title.id);
              return (
                <TitleCard key={title.id} title={title}>
                  <p className="reason">{reason}</p>
                  <button
                    type="button"
                    className={`btn ${isAdded ? "btn-ghost" : "btn-primary"} btn-sm`}
                    onClick={() => toggleAdded(title.id)}
                    aria-pressed={isAdded}
                  >
                    {isAdded ? <><Check size={16} /> On your list</> : <><Plus size={16} /> Add to list</>}
                  </button>
                </TitleCard>
              );
            })}
          </div>
          )}
        </section>

        <section className="dash-section">
          <div className="section-head">
            <h2 className="section-title">Your log</h2>
            <div className="filters" role="tablist" aria-label="Filter by type">
              {filters.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={filter === value}
                  className={`chip${filter === value ? " chip-active" : ""}`}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {filteredLog.length === 0 ? (
            <p className="muted empty">Nothing logged here yet.</p>
          ) : (
            <div className="card-grid">
              {filteredLog.map(({ title, status, rating, opinion }) => (
                <TitleCard
                  key={title.id}
                  title={title}
                  badge={<span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>}
                >
                  {opinion && (
                    <span className={`opinion opinion-${opinion}`}>
                      {opinion === "liked" ? <Heart size={14} fill="currentColor" /> : <ThumbsDown size={14} />}
                      {opinion === "liked" ? "Liked it" : "Not for me"}
                    </span>
                  )}
                  <label className="rating">
                    <Star size={16} className="rating-star" />
                    <span className="visually-hidden">Your rating for {title.name}</span>
                    <select
                      value={rating ?? ""}
                      onChange={(e) => setRating(title.id, e.target.value ? Number(e.target.value) : undefined)}
                    >
                      <option value="">Not rated</option>
                      {RATINGS.map((n) => (
                        <option key={n} value={n}>{n} / 10</option>
                      ))}
                    </select>
                  </label>
                </TitleCard>
              ))}
            </div>
          )}
        </section>

        <section className="dash-section">
          <h2 className="section-title">
            <CalendarDays size={20} className="section-icon" /> Coming soon
          </h2>
          {upcoming.length === 0 ? (
            <p className="muted empty">Nothing announced yet.</p>
          ) : (
          <ul className="upcoming">
            {upcoming.map(({ title, releaseDate, whereToWatch }) => (
              <li key={title.id} className="upcoming-item">
                <div className="upcoming-swatch" style={{ background: title.posterGradient }} aria-hidden="true" />
                <div className="upcoming-info">
                  <strong>{title.name}</strong>
                  <span className="muted">{title.genres.join(", ")}</span>
                </div>
                <div className="upcoming-when">
                  <strong>{dateFormat.format(new Date(releaseDate))}</strong>
                  <span className="muted">{whereToWatch}</span>
                </div>
              </li>
            ))}
          </ul>
          )}
        </section>
        </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: string | number }) {
  return (
    <div className="stat">
      <div className="stat-icon">{icon}</div>
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{label}</div>
      </div>
    </div>
  );
}
