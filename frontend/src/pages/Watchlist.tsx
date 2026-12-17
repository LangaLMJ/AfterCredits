import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Trash2 } from "lucide-react";
import FormatChips from "../components/FormatChips";
import LogTitleButton from "../components/LogTitleButton";
import Navbar from "../components/Navbar";
import TitleCard from "../components/TitleCard";
import JustWatchCredit from "../components/JustWatchCredit";
import TmdbAttribution from "../components/TmdbAttribution";
import { ALL_FORMATS, errorMessage } from "../lib/db";
import { bySoonest, isJustReleased, isReleased, upcomingLabel, type Release } from "../lib/releases";
import { openSearch } from "../lib/search-bar";
import { resolveTitles } from "../lib/titles";
import { useToast } from "../lib/toast-context";
import { useWatchlist } from "../lib/watchlist-context";
import { useWatchlistReleases } from "../lib/watchlist-releases";
import { KIND_PLURAL, type Title, type TitleKind } from "../mock/titles";

type Sort = "added" | "release" | "az";

const SORTS: { value: Sort; label: string }[] = [
  { value: "added", label: "Recently added" },
  { value: "release", label: "Release date" },
  { value: "az", label: "A–Z" },
];

interface Item {
  title: Title;
  release: Release;
}

/** `items` come in newest added first. */
function sortItems(items: Item[], sort: Sort): Item[] {
  if (sort === "az") {
    return [...items].sort((a, b) =>
      a.title.name.localeCompare(b.title.name, undefined, { sensitivity: "base", numeric: true }),
    );
  }
  if (sort === "release") {
    return [...items].sort((a, b) => bySoonest(b.release, a.release)); // newest first
  }
  return items;
}

export default function Watchlist() {
  const { remove } = useWatchlist();
  const { idList, releaseOf, today, loading } = useWatchlistReleases();
  const { showToast } = useToast();
  const [titles, setTitles] = useState<Map<string, Title>>(new Map());
  const [error, setError] = useState("");
  const [params, setParams] = useSearchParams();
  const idsKey = idList.join(",");

  // Look up any titles we haven't loaded yet.
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    resolveTitles(idsKey.split(","))
      .then((found) => !cancelled && setTitles((prev) => new Map([...prev, ...found])))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  async function handleRemove(title: Title) {
    try {
      await remove(title.id);
    } catch (err) {
      showToast({ message: `Couldn't remove ${title.name}: ${errorMessage(err)}` });
    }
  }

  const visible = idList.map((id) => titles.get(id)).filter((t): t is Title => Boolean(t));
  const stillLoading = loading || (idList.length > 0 && visible.length === 0 && !error);

  // The URL holds the filter and sort; anything missing or invalid means the default.
  const format = ALL_FORMATS.find((f) => f === params.get("format")) ?? null;
  const sort = SORTS.find((s) => s.value === params.get("sort"))?.value ?? "added";
  const countOf = (kind: TitleKind) => visible.filter((t) => t.kind === kind).length;
  const counts = { all: visible.length, movie: countOf("movie"), series: countOf("series"), anime: countOf("anime") };
  const shown = visible
    .filter((title) => !format || title.kind === format)
    .map((title): Item => {
      // Just added and still being looked up: use the main date meanwhile.
      const main: Release = { date: title.releaseDate ?? null, precision: title.releaseDate ? "day" : "none" };
      return { title, release: releaseOf(title.id) ?? main };
    });
  const ready = sortItems(shown.filter((item) => isReleased(item.release, today)), sort);
  const upcoming = shown
    .filter((item) => !isReleased(item.release, today))
    .sort((a, b) => bySoonest(a.release, b.release));

  function setParam(name: "format" | "sort", value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    if (next.toString() !== params.toString()) setParams(next);
  }

  // The last title in the selected format just went: back to All. Opening a link to an
  // empty format doesn't count, that shows the empty state. (Layout effect: no flash of it.)
  const formatCount = format ? counts[format] : 0;
  const previous = useRef({ format, count: 0 });
  useLayoutEffect(() => {
    if (stillLoading) return;
    const emptied = format && previous.current.format === format && previous.current.count > 0 && formatCount === 0;
    previous.current = { format, count: formatCount };
    if (!emptied) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("format");
        return next;
      },
      { replace: true },
    );
  }, [stillLoading, format, formatCount, setParams]);

  function renderCard({ title, release }: Item) {
    return (
      <TitleCard
        key={title.id}
        title={title}
        loggable={false}
        badge={isJustReleased(release, today) ? <span className="new-episode-badge">Just released</span> : undefined}
      >
        {!isReleased(release, today) && <span className="release-badge">{upcomingLabel(release, today)}</span>}
        <div className="button-row">
          <LogTitleButton title={title} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleRemove(title)}>
            <Trash2 size={15} /> Remove
          </button>
        </div>
      </TitleCard>
    );
  }

  return (
    <>
      <Navbar variant="app" />
      <main className="dashboard container">
        <h1 className="dash-title">Watchlist</h1>
        {stillLoading ? (
          <p className="muted page-status">Loading your watchlist…</p>
        ) : error ? (
          <p className="form-error" role="alert">Couldn't load your watchlist: {error}</p>
        ) : idList.length === 0 ? (
          <p className="placeholder-box">
            Nothing here yet. Use the bookmark on any title, or choose “Want to watch” when logging.
          </p>
        ) : (
          <>
            <div className="watchlist-controls">
              <FormatChips
                formats={ALL_FORMATS.filter((f) => counts[f] > 0)}
                value={format}
                onChange={(value) => setParam("format", value)}
                counts={counts}
                label="Filter by format"
              />
              <select
                className="select"
                aria-label="Sort Ready to watch by"
                value={sort}
                onChange={(e) => setParam("sort", e.target.value === "added" ? null : e.target.value)}
              >
                {SORTS.map(({ value, label }) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            {format && shown.length === 0 ? (
              <div className="placeholder-box watchlist-empty">
                <p>No {KIND_PLURAL[format].toLowerCase()} on your watchlist yet</p>
                <button type="button" className="btn btn-primary btn-sm" onClick={openSearch}>
                  <Search size={15} /> Search titles
                </button>
              </div>
            ) : (
              <>
                <section className="dash-section">
                  <h2 className="section-title">Ready to watch</h2>
                  {ready.length > 0 ? (
                    <>
                      <div className="card-grid">{ready.map(renderCard)}</div>
                      <JustWatchCredit titleIds={ready.map((item) => item.title.id)} />
                    </>
                  ) : (
                    <p className="muted">Nothing here is out yet.</p>
                  )}
                </section>
                {upcoming.length > 0 && (
                  <section className="dash-section">
                    <h2 className="section-title">Upcoming</h2>
                    <div className="card-grid">{upcoming.map(renderCard)}</div>
                    <JustWatchCredit titleIds={upcoming.map((item) => item.title.id)} />
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
