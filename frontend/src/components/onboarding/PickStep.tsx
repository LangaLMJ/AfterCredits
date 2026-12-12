import { useMemo, useState } from "react";
import { ArrowLeft, Heart, Search, ThumbsDown } from "lucide-react";
import Poster from "../Poster";
import {
  KIND_LABEL,
  MOCK_TITLES,
  ONBOARDING_TITLE_IDS,
  type Opinion,
  type Title,
  type TitleKind,
} from "../../mock/titles";

export const MIN_PICKS = 5;
export const TARGET_PICKS = 10;

const PLURAL_LABEL: Record<TitleKind, string> = { movie: "Movies", series: "Series", anime: "Anime" };

/** Interleaves titles by format so the grid stays balanced (movie, series, anime, movie, ...). */
function balance(titles: Title[], formats: TitleKind[]): Title[] {
  const buckets = formats.map((f) => titles.filter((t) => t.kind === f));
  const longest = Math.max(0, ...buckets.map((b) => b.length));
  const out: Title[] = [];
  for (let i = 0; i < longest; i++) {
    for (const bucket of buckets) if (bucket[i]) out.push(bucket[i]);
  }
  return out;
}

interface PickStepProps {
  formats: TitleKind[];
  picks: Map<string, Opinion>;
  onCyclePick: (titleId: string) => void;
  onBack: () => void;
  onFinish: () => void;
  saving: boolean;
  saveError: string;
}

export default function PickStep({ formats, picks, onCyclePick, onBack, onFinish, saving, saveError }: PickStepProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | TitleKind>("all");

  const visible = useMemo(() => {
    const inFormats = (t: Title) => formats.includes(t.kind) && (filter === "all" || t.kind === filter);
    const q = query.trim().toLowerCase();
    if (q) {
      // TODO: search a real title catalogue (e.g. TMDB) instead of the mock list.
      return MOCK_TITLES.filter((t) => inFormats(t) && t.name.toLowerCase().includes(q));
    }
    const curated = MOCK_TITLES.filter((t) => ONBOARDING_TITLE_IDS.includes(t.id) && inFormats(t));
    return balance(curated, formats);
  }, [formats, filter, query]);

  const count = picks.size;
  const pickedKinds = new Set([...picks.keys()].map((id) => MOCK_TITLES.find((t) => t.id === id)?.kind));
  const missingFormats = count > 0 ? formats.filter((f) => !pickedKinds.has(f)) : [];

  return (
    <section className="onboarding-step onboarding-step-wide">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <ArrowLeft size={16} /> Back
      </button>
      <p className="eyebrow">Step 2 of 2</p>
      <h1 className="onboarding-title">Pick 5 to 10 you've watched</h1>
      <p className="muted onboarding-subtitle">
        Tap once if you liked it, again if you didn't, and a third time to clear it.
      </p>

      <div className="pick-controls">
        <label className="search">
          <Search size={18} className="search-icon" />
          <span className="visually-hidden">Search titles</span>
          <input
            type="search"
            placeholder={`Search ${formats.map((f) => PLURAL_LABEL[f].toLowerCase()).join(", ")}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="filters" role="tablist" aria-label="Filter by type">
          {(["all", ...formats] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              className={`chip${filter === value ? " chip-active" : ""}`}
              onClick={() => setFilter(value)}
            >
              {value === "all" ? "All" : PLURAL_LABEL[value]}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="muted empty">No matches. Try a different search.</p>
      ) : (
        <div className="pick-grid">
          {visible.map((title) => {
            const opinion = picks.get(title.id);
            const stateLabel = opinion === "liked" ? "liked" : opinion === "disliked" ? "didn't like" : "not picked";
            return (
              <button
                key={title.id}
                type="button"
                className={`pick-tile${opinion ? ` pick-${opinion}` : ""}`}
                onClick={() => onCyclePick(title.id)}
                aria-label={`${title.name}, ${KIND_LABEL[title.kind]}, ${title.year}: ${stateLabel}`}
              >
                <div className="pick-poster">
                  <Poster title={title} />
                  <span className="type-badge">{KIND_LABEL[title.kind]}</span>
                  {opinion && (
                    <span className="pick-mark" aria-hidden="true">
                      {opinion === "liked" ? <Heart size={20} fill="currentColor" /> : <ThumbsDown size={20} />}
                    </span>
                  )}
                </div>
                <span className="pick-name">{title.name}</span>
                <span className="pick-year">{title.year}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="pick-bar">
        <div className="pick-bar-inner">
          <div className="pick-bar-status">
            <span className="pick-count">
              <strong>{count}</strong> of {TARGET_PICKS} picked
            </span>
            <div className="progress-bar" aria-hidden="true">
              <div className="progress-fill" style={{ width: `${Math.min(count / TARGET_PICKS, 1) * 100}%` }} />
            </div>
            <span className="pick-bar-note" role="status">
              {count >= TARGET_PICKS
                ? "That's plenty, you can always add more later"
                : count < MIN_PICKS
                  ? `Pick ${MIN_PICKS - count} more to continue`
                  : missingFormats.length > 0
                    ? `No ${missingFormats.map((f) => PLURAL_LABEL[f].toLowerCase()).join(" or ")} yet. Adding one helps us tune those picks.`
                    : "Nice. Add a few more or continue."}
            </span>
            {saveError && <span className="form-error" role="alert">Couldn't save: {saveError}</span>}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={count < MIN_PICKS || saving}
            onClick={onFinish}
          >
            {saving ? "Saving…" : "Continue"}
          </button>
        </div>
      </div>
    </section>
  );
}
