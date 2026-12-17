import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Building2, Clapperboard, Search, Tag, UserRound, X } from "lucide-react";
import SearchChips from "./SearchChips";
import TitleStatusBadge from "./TitleStatusBadge";
import TrailerButton from "./TrailerButton";
import LogTitleButton from "./LogTitleButton";
import Poster from "./Poster";
import WatchlistButton from "./WatchlistButton";
import { isAbortError, smartSearch, type EntityKind, type SearchEntity, type SmartResults } from "../lib/api";
import { ALL_FORMATS, errorMessage } from "../lib/db";
import { useClickOutside } from "../lib/hooks";
import { useProfile } from "../lib/profile-context";
import { ENTITY_LABEL, entityPath, searchPath } from "../lib/search";
import { titlePath } from "../lib/titles";
import { KIND_LABEL, type Title, type TitleKind } from "../mock/titles";

const MAX_TITLES = 6;
const MAX_ENTITIES = 3; // per group
const SEARCH_DELAY_MS = 300;

interface Results {
  /** The request these belong to. */
  key: string;
  data: SmartResults | null;
  error: string;
}

/** One row the arrow keys can reach. */
type Option = { title: Title } | { entity: SearchEntity };

const ENTITY_ICON: Record<EntityKind, typeof Tag> = {
  person: UserRound,
  company: Building2,
  collection: Clapperboard,
  keyword: Tag,
};

function groupsOf(data: SmartResults | null): { label: string; options: Option[] }[] {
  if (!data) return [];
  const entities = (list: SearchEntity[]) => list.slice(0, MAX_ENTITIES).map((entity) => ({ entity }));
  return [
    { label: "Titles", options: data.titles.slice(0, MAX_TITLES).map((title) => ({ title })) },
    { label: "People", options: entities(data.people) },
    { label: "Studios and franchises", options: [...entities(data.companies), ...entities(data.collections)] },
    { label: "Themes", options: entities(data.keywords) },
  ].filter((group) => group.options.length > 0);
}

interface GlobalSearchProps {
  /** "inline" sits in the navbar; "overlay" is the full-width mobile version. */
  variant?: "inline" | "overlay";
  onClose?: () => void;
}

export default function GlobalSearch({ variant = "inline", onClose }: GlobalSearchProps) {
  const navigate = useNavigate();
  const { profile, loading: profileLoading } = useProfile();
  const formatsKey = (profile?.formats ?? ALL_FORMATS).join(",");
  const neverShowKey = (profile?.neverShow ?? []).join(",");

  const [query, setQuery] = useState("");
  /** Keys of the "Showing:" chips the user removed from this query. */
  const [without, setWithout] = useState<string[]>([]);
  const [open, setOpen] = useState(variant === "overlay");
  const [active, setActive] = useState(-1);
  const [results, setResults] = useState<Results>({ key: "", data: null, error: "" });
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const trimmed = query.trim();
  const withoutKey = without.join(",");
  const requestKey = [trimmed, withoutKey, formatsKey, neverShowKey].join("|");

  // Search after a short pause in typing, limited to what the user wants to see.
  useEffect(() => {
    if (!trimmed || profileLoading) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      smartSearch(
        { q: trimmed, without: withoutKey.split(",").filter(Boolean) },
        formatsKey.split(",") as TitleKind[],
        neverShowKey.split(",").filter(Boolean),
        controller.signal,
      )
        .then((data) => setResults({ key: requestKey, data, error: "" }))
        .catch((err) => {
          if (!isAbortError(err)) setResults({ key: requestKey, data: null, error: errorMessage(err) });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, withoutKey, formatsKey, neverShowKey, requestKey, profileLoading]);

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

  const groups = trimmed ? groupsOf(results.data) : [];
  const options = groups.flatMap((group) => group.options);
  const seeAllIndex = options.length; // the "See all results" row comes last
  const showDropdown = open && trimmed.length > 0;

  const optionId = (i: number) => `${listId}-option-${i}`;

  // Keep the highlighted row in view when the list is longer than the screen.
  function moveTo(index: number) {
    setActive(index);
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  }

  function reset() {
    setQuery("");
    setWithout([]);
    close();
    inputRef.current?.blur();
  }

  function seeAll() {
    if (!trimmed) return;
    navigate(searchPath(trimmed, without));
    reset();
  }

  function openOption(option: Option) {
    navigate("title" in option ? (titlePath(option.title.id) ?? searchPath(option.title.name)) : entityPath(option.entity));
    reset();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      moveTo(Math.min(active + 1, seeAllIndex));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveTo(Math.max(active - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && active < options.length) openOption(options[active]);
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

  const waitingForResults = results.key !== requestKey;

  function renderOption(option: Option, i: number) {
    const rowProps = {
      id: optionId(i),
      role: "option",
      "aria-selected": active === i,
      className: `search-result${active === i ? " search-result-active" : ""}`,
      onMouseEnter: () => setActive(i),
      onClick: () => openOption(option),
    };
    if ("entity" in option) {
      const { entity } = option;
      const Icon = ENTITY_ICON[entity.kind];
      return (
        <div key={`${entity.kind}-${entity.id}`} {...rowProps}>
          <span className={`entity-image entity-image-${entity.kind}`}>
            {entity.imageUrl ? <img src={entity.imageUrl} alt="" loading="lazy" /> : <Icon size={18} />}
          </span>
          <div className="search-result-info">
            <span className="search-result-name">{entity.name}</span>
            <span className="search-result-meta">
              <span>{ENTITY_LABEL[entity.kind]}</span>
              {entity.detail && <span className="entity-detail">{entity.detail}</span>}
            </span>
          </div>
        </div>
      );
    }
    const { title } = option;
    return (
      <div key={title.id} {...rowProps}>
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
      </div>
    );
  }

  return (
    <div className={`global-search global-search-${variant}`} ref={rootRef}>
      <div className="global-search-field">
        <Search size={17} className="search-icon" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search titles, people, studios and themes"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showDropdown && active >= 0 ? optionId(active) : undefined}
          placeholder="Search movies, series, anime…"
          autoFocus={variant === "overlay"}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setWithout([]);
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
          <SearchChips
            chips={results.data?.interpretation ?? []}
            disabled={waitingForResults}
            onLeave={reset}
            onRemove={(key) => {
              setWithout((keys) => [...keys, key]);
              setActive(-1);
            }}
          />
          <div id={listId} role="listbox" aria-label="Search results" className="search-results">
            {groups.map((group) => (
              <div key={group.label} role="group" aria-label={group.label}>
                <p className="search-group-label" aria-hidden="true">{group.label}</p>
                {group.options.map((option) => renderOption(option, options.indexOf(option)))}
              </div>
            ))}
            <div
              id={optionId(seeAllIndex)}
              role="option"
              aria-selected={active === seeAllIndex}
              className={`search-see-all${active === seeAllIndex ? " search-result-active" : ""}`}
              onMouseEnter={() => setActive(seeAllIndex)}
              onClick={seeAll}
            >
              See all results for “{trimmed}” <ArrowRight size={15} />
            </div>
          </div>
          {waitingForResults && options.length === 0 && <p className="search-status muted">Searching…</p>}
          {!waitingForResults && results.error && <p className="search-status form-error">{results.error}</p>}
          {!waitingForResults && !results.error && options.length === 0 && (
            <p className="search-status muted">No matches for what you watch.</p>
          )}
        </div>
      )}
    </div>
  );
}
