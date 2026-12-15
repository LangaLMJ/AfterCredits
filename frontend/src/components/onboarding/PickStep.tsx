import { useEffect, useState } from "react";
import { ArrowLeft, Heart, Search, ThumbsDown } from "lucide-react";
import Poster from "../Poster";
import { getOnboardingTitles, isAbortError, searchTitles } from "../../lib/api";
import { MIN_PICKS, errorMessage } from "../../lib/db";
import { KIND_LABEL, type OnboardingOpinion, type Title, type TitleKind } from "../../mock/titles";

export const TARGET_PICKS = 10;

const PLURAL_LABEL: Record<TitleKind, string> = { movie: "Movies", series: "Series", anime: "Anime" };

const SEARCH_DELAY_MS = 300;

export interface Pick {
  title: Title;
  opinion: OnboardingOpinion;
}

interface ListState {
  titles: Title[];
  loading: boolean;
  error: string;
}

const EMPTY_LIST: ListState = { titles: [], loading: true, error: "" };

interface PickStepProps {
  /** Picking again after a taste reset, rather than as step 2 of onboarding. */
  fresh?: boolean;
  formats: TitleKind[];
  region: string;
  picks: Map<string, Pick>;
  onCyclePick: (title: Title) => void;
  onBack: () => void;
  onFinish: () => void;
  saving: boolean;
  saveError: string;
}

export default function PickStep({
  fresh = false,
  formats,
  region,
  picks,
  onCyclePick,
  onBack,
  onFinish,
  saving,
  saveError,
}: PickStepProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | TitleKind>("all");
  const [grid, setGrid] = useState<ListState>(EMPTY_LIST);
  const [results, setResults] = useState<ListState>(EMPTY_LIST);
  const formatsKey = formats.join(",");
  const trimmedQuery = query.trim();

  // Popular titles for the chosen formats and region.
  useEffect(() => {
    const controller = new AbortController();
    getOnboardingTitles(formatsKey.split(",") as TitleKind[], region, controller.signal)
      .then((titles) => setGrid({ titles, loading: false, error: "" }))
      .catch((err) => {
        if (!isAbortError(err)) setGrid({ titles: [], loading: false, error: errorMessage(err) });
      });
    return () => controller.abort();
  }, [formatsKey, region]);

  // Search as you type, waiting for a short pause so we don't call the API on every key.
  useEffect(() => {
    if (!trimmedQuery) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setResults(EMPTY_LIST);
      searchTitles(trimmedQuery, formatsKey.split(",") as TitleKind[], controller.signal)
        .then((titles) => setResults({ titles, loading: false, error: "" }))
        .catch((err) => {
          if (!isAbortError(err)) setResults({ titles: [], loading: false, error: errorMessage(err) });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, formatsKey]);

  const list = trimmedQuery ? results : grid;
  const visible = list.titles.filter((t) => filter === "all" || t.kind === filter);

  const count = picks.size;
  const pickedKinds = new Set([...picks.values()].map((p) => p.title.kind));
  const missingFormats = count > 0 ? formats.filter((f) => !pickedKinds.has(f)) : [];

  return (
    <section className="onboarding-step onboarding-step-wide">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <ArrowLeft size={16} /> Back
      </button>
      <p className="eyebrow">{fresh ? "Start fresh" : "Step 2 of 2"}</p>
      <h1 className="onboarding-title">
        {fresh ? `Pick ${MIN_PICKS} titles you've enjoyed` : "Pick 5 to 10 you've watched"}
      </h1>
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

      {list.loading ? (
        <p className="muted empty">{trimmedQuery ? "Searching…" : "Loading titles…"}</p>
      ) : list.error ? (
        <p className="form-error" role="alert">Couldn't load titles: {list.error}</p>
      ) : visible.length === 0 ? (
        <p className="muted empty">{trimmedQuery ? "No matches. Try a different search." : "No titles to show."}</p>
      ) : (
        <div className="pick-grid">
          {visible.map((title) => {
            const opinion = picks.get(title.id)?.opinion;
            const stateLabel = opinion === "liked" ? "liked" : opinion === "disliked" ? "didn't like" : "not picked";
            return (
              <button
                key={title.id}
                type="button"
                className={`pick-tile${opinion ? ` pick-${opinion}` : ""}`}
                onClick={() => onCyclePick(title)}
                aria-label={`${title.name}, ${KIND_LABEL[title.kind]}${title.year ? `, ${title.year}` : ""}: ${stateLabel}`}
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
                {title.year && <span className="pick-year">{title.year}</span>}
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
