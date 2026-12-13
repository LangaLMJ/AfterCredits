import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Search, X } from "lucide-react";
import TitleStatusBadge from "./TitleStatusBadge";
import TrailerButton from "./TrailerButton";
import LogTitleButton from "./LogTitleButton";
import Poster from "./Poster";
import WatchlistButton from "./WatchlistButton";
import { isAbortError, searchTitles } from "../lib/api";
import { ALL_FORMATS, errorMessage } from "../lib/db";
import { useClickOutside } from "../lib/hooks";
import { useProfile } from "../lib/profile-context";
import { KIND_LABEL, type Title, type TitleKind } from "../mock/titles";

const MAX_RESULTS = 6;
const SEARCH_DELAY_MS = 300;

interface Results {
  query: string;
  titles: Title[];
  loading: boolean;
  error: string;
}

interface GlobalSearchProps {
  /** "inline" sits in the navbar; "overlay" is the full-width mobile version. */
  variant?: "inline" | "overlay";
  onClose?: () => void;
}

export default function GlobalSearch({ variant = "inline", onClose }: GlobalSearchProps) {
  const navigate = useNavigate();
  const { profile } = useProfile();
  const formatsKey = (profile?.formats ?? ALL_FORMATS).join(",");

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(variant === "overlay");
  const [active, setActive] = useState(-1);
  const [results, setResults] = useState<Results>({ query: "", titles: [], loading: false, error: "" });
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const trimmed = query.trim();

  // Search after a short pause in typing, limited to the user's formats.
  useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setResults((r) => ({ ...r, loading: true, error: "" }));
      searchTitles(trimmed, formatsKey.split(",") as TitleKind[], controller.signal)
        .then((titles) => setResults({ query: trimmed, titles: titles.slice(0, MAX_RESULTS), loading: false, error: "" }))
        .catch((err) => {
          if (!isAbortError(err)) setResults({ query: trimmed, titles: [], loading: false, error: errorMessage(err) });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, formatsKey]);

  // Press "/" anywhere (outside a text field) to jump to search.
  useEffect(() => {
    if (variant !== "inline") return;
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
      setOpen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant]);

  const close = useCallback(() => {
    setOpen(false);
    setActive(-1);
    if (variant === "overlay") onClose?.();
  }, [variant, onClose]);

  useClickOutside(rootRef, close, open && variant === "inline");

  const titles = trimmed ? results.titles : [];
  const seeAllIndex = titles.length; // the "See all results" row comes after the titles
  const showDropdown = open && trimmed.length > 0;

  function reset() {
    setQuery("");
    close();
    inputRef.current?.blur();
  }

  function seeAll() {
    if (!trimmed) return;
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
    reset();
  }

  function openTitle(title: Title) {
    // TODO: open a title details page once it exists. Until then, show search results for it.
    navigate(`/search?q=${encodeURIComponent(title.name)}`);
    reset();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, seeAllIndex));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && active < titles.length) openTitle(titles[active]);
      else seeAll();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (variant === "inline") {
        close();
        inputRef.current?.blur();
      } else {
        close();
      }
    }
  }

  const optionId = (i: number) => `${listId}-option-${i}`;
  const waitingForResults = results.loading || results.query !== trimmed;

  return (
    <div className={`global-search global-search-${variant}`} ref={rootRef}>
      <div className="global-search-field">
        <Search size={17} className="search-icon" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search movies, series and anime"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showDropdown && active >= 0 ? optionId(active) : undefined}
          placeholder="Search movies, series, anime…"
          autoFocus={variant === "overlay"}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
        />
        {variant === "inline" && !query && <kbd className="search-shortcut" aria-hidden="true">/</kbd>}
        {variant === "overlay" && (
          <button type="button" className="icon-button" aria-label="Close search" onClick={close}>
            <X size={18} />
          </button>
        )}
      </div>

      {showDropdown && (
        <div className="search-dropdown">
          <ul id={listId} role="listbox" aria-label="Search results" className="search-results">
            {titles.map((title, i) => (
              <li
                key={title.id}
                id={optionId(i)}
                role="option"
                aria-selected={active === i}
                className={`search-result${active === i ? " search-result-active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => openTitle(title)}
              >
                <Poster title={title} className="poster-thumb" />
                <div className="search-result-info">
                  <span className="search-result-name">{title.name}</span>
                  <span className="search-result-meta">
                    <span className="type-badge type-badge-inline">{KIND_LABEL[title.kind]}</span>
                    {title.year && <span>{title.year}</span>}
                    <TitleStatusBadge titleId={title.id} />
                  </span>
                </div>
                <div className="search-result-actions">
                  <TrailerButton title={title} variant="compact" />
                  <LogTitleButton title={title} compact />
                  <WatchlistButton titleId={title.id} compact />
                </div>
              </li>
            ))}
            <li
              id={optionId(seeAllIndex)}
              role="option"
              aria-selected={active === seeAllIndex}
              className={`search-see-all${active === seeAllIndex ? " search-result-active" : ""}`}
              onMouseEnter={() => setActive(seeAllIndex)}
              onClick={seeAll}
            >
              See all results for “{trimmed}” <ArrowRight size={15} />
            </li>
          </ul>
          {waitingForResults && titles.length === 0 && <p className="search-status muted">Searching…</p>}
          {!waitingForResults && results.error && <p className="search-status form-error">{results.error}</p>}
          {!waitingForResults && !results.error && titles.length === 0 && (
            <p className="search-status muted">No matches in your formats.</p>
          )}
        </div>
      )}
    </div>
  );
}
