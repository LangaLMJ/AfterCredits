import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import Dropdown, { SingleSelect } from "./Dropdown";
import FormatChips from "./FormatChips";
import { ALL_FORMATS } from "../lib/db";
import { SORTS, filterOptions, type Option, type SearchFilters, type Sort } from "../lib/search-filters";
import { KIND_PLURAL, type Title } from "../mock/titles";

const GENRES_SHOWN = 6;
const NO_FILTERS: SearchFilters = { format: null, decade: null, genres: [] };

interface SearchFilterBarProps {
  /** Every result, before filtering. */
  titles: Title[];
  /** How many are left after filtering. */
  shown: number;
  filters: SearchFilters;
  sort: Sort;
  onChange: (filters: SearchFilters, sort: Sort) => void;
}

function GenreOptions({ options, value, onChange }: { options: Option[]; value: string[]; onChange: (value: string[]) => void }) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = all ? options : options.filter((o, i) => i < GENRES_SHOWN || value.includes(o.value));

  // "Show all" is gone once used: carry on from the first genre it added.
  useEffect(() => {
    if (all) listRef.current?.querySelectorAll<HTMLElement>("[data-option]")[GENRES_SHOWN]?.focus();
  }, [all]);

  return (
    <div role="group" aria-label="Genre" ref={listRef}>
      {shown.map((option) => (
        <label key={option.value} className="menu-item dropdown-option">
          <input
            type="checkbox"
            data-option
            checked={value.includes(option.value)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, option.value] : value.filter((genre) => genre !== option.value))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.click(); // as well as Space
            }}
          />
          <span>{option.value}</span>
          <span className="option-count">{option.count}</span>
        </label>
      ))}
      {shown.length < options.length && (
        <button type="button" data-option className="link-button dropdown-more" onClick={() => setAll(true)}>
          Show all {options.length} genres
        </button>
      )}
    </div>
  );
}

/** Format, decade, genre and sort for the search page, with a chip per active filter below. */
export default function SearchFilterBar({ titles, shown, filters, sort, onChange }: SearchFilterBarProps) {
  const { format, decade, genres } = filters;
  const options = filterOptions(titles, filters);
  const [open, setOpen] = useState<"decade" | "genre" | "filters" | "sort" | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // On phones, Decade and Genre become one "Filters" button when the bar doesn't fit on a line.
  // (CSS hides one or the other.) Not while a list is open: its button could disappear.
  const fit = useCallback(() => {
    const bar = barRef.current;
    if (!bar || bar.querySelector("[aria-expanded=true]")) return;
    bar.dataset.measuring = "true";
    const tight = bar.scrollWidth > bar.clientWidth;
    delete bar.dataset.measuring;
    bar.dataset.tight = String(tight);
  }, []);
  useLayoutEffect(fit); // after every render: labels change width
  useEffect(() => {
    const observer = new ResizeObserver(fit);
    if (barRef.current) observer.observe(barRef.current);
    return () => observer.disconnect();
  }, [fit]);

  const toggle = (name: typeof open) => (isOpen: boolean) => setOpen(isOpen ? name : null);
  const update = (changes: Partial<SearchFilters>) => onChange({ ...filters, ...changes }, sort);

  const decadeList = (
    <SingleSelect
      label="Decade"
      options={options.decades.map((o) => ({ value: o.value, label: o.value, count: o.count }))}
      value={decade}
      onSelect={(value) => {
        update({ decade: value === decade ? null : value }); // picking it again turns it off
        if (open === "decade") setOpen(null);
      }}
    />
  );
  const genreList = <GenreOptions options={options.genres} value={genres} onChange={(value) => update({ genres: value })} />;
  const formatCounts = Object.fromEntries(options.formats.map((o) => [o.value, o.count]));
  const hidden = Number(decade !== null) + genres.length;

  const chips = [
    ...(format ? [{ label: KIND_PLURAL[format], without: { format: null } }] : []),
    ...(decade ? [{ label: decade, without: { decade: null } }] : []),
    ...genres.map((genre) => ({ label: genre, without: { genres: genres.filter((g) => g !== genre) } })),
  ];

  return (
    <div className="search-filters">
      <div className="filter-bar" ref={barRef}>
        {options.formats.length > 0 && (
          <FormatChips
            formats={ALL_FORMATS.filter((f) => f in formatCounts)}
            value={format}
            onChange={(value) => update({ format: value })}
            counts={{ movie: 0, series: 0, anime: 0, ...formatCounts, all: options.allFormats }}
            label="Filter by format"
          />
        )}
        {options.decades.length > 0 && (
          <Dropdown
            className="filter-separate"
            label={decade ?? "Decade"}
            title="Decade"
            active={decade !== null}
            open={open === "decade"}
            onOpenChange={toggle("decade")}
          >
            {decadeList}
          </Dropdown>
        )}
        {options.genres.length > 0 && (
          <Dropdown
            className="filter-separate"
            label={genres.length === 0 ? "Genre" : genres.length === 1 ? `Genre: ${genres[0]}` : `Genres: ${genres.length}`}
            title="Genre"
            active={genres.length > 0}
            open={open === "genre"}
            onOpenChange={toggle("genre")}
          >
            {genreList}
          </Dropdown>
        )}
        <Dropdown
          className="filter-combined"
          label={
            <>
              <SlidersHorizontal size={15} aria-hidden="true" /> Filters
              {hidden > 0 && (
                <span className="filter-badge">
                  {hidden} <span className="visually-hidden">active</span>
                </span>
              )}
            </>
          }
          title="Filters"
          active={hidden > 0}
          open={open === "filters"}
          onOpenChange={toggle("filters")}
        >
          <p className="dropdown-group">Decade</p>
          {decadeList}
          <p className="dropdown-group">Genre</p>
          {genreList}
        </Dropdown>
        <Dropdown
          className="filter-sort"
          label={
            <>
              <span className="muted">Sort:</span>
              {SORTS.find((s) => s.value === sort)?.label}
            </>
          }
          title="Sort by"
          open={open === "sort"}
          onOpenChange={toggle("sort")}
        >
          <SingleSelect
            label="Sort by"
            options={SORTS}
            value={sort}
            onSelect={(value) => {
              onChange(filters, value);
              setOpen(null);
            }}
          />
        </Dropdown>
      </div>

      <div className="filter-summary">
        <span className="muted" role="status">{shown} {shown === 1 ? "title" : "titles"}</span>
        {chips.length > 0 && (
          <>
            {chips.map(({ label, without }) => (
              <button
                key={label}
                type="button"
                className="chip search-chip"
                aria-label={`Remove ${label}`}
                onClick={() => update(without)}
              >
                {label} <X size={13} />
              </button>
            ))}
            <button type="button" className="link-button" onClick={() => onChange(NO_FILTERS, sort)}>Clear all</button>
          </>
        )}
      </div>
    </div>
  );
}
