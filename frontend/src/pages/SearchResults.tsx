import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import LogTitleButton from "../components/LogTitleButton";
import Navbar from "../components/Navbar";
import SearchChips from "../components/SearchChips";
import SearchFilterBar from "../components/SearchFilterBar";
import JustWatchCredit from "../components/JustWatchCredit";
import SearchHeader from "../components/SearchHeader";
import TitleCard from "../components/TitleCard";
import TmdbAttribution from "../components/TmdbAttribution";
import WatchlistButton from "../components/WatchlistButton";
import { isAbortError, smartSearch, type SmartResults } from "../lib/api";
import { ALL_FORMATS, errorMessage } from "../lib/db";
import { useProfile } from "../lib/profile-context";
import { readSearch } from "../lib/search";
import { NO_RESULTS_HINT, searchExamples } from "../lib/search-suggestions";
import { filterTitles, readFilters, readSort, sortTitles, writeFilters, type SearchFilters, type Sort } from "../lib/search-filters";
import type { TitleKind } from "../mock/titles";

interface Results {
  key: string;
  data: SmartResults | null;
  error: string;
}

export default function SearchResults() {
  const [params, setParams] = useSearchParams();
  const search = readSearch(params);
  const searchKey = search ? JSON.stringify(search) : "";
  const { profile, loading: profileLoading } = useProfile();
  const formatsKey = (profile?.formats ?? ALL_FORMATS).join(",");
  const neverShowKey = (profile?.neverShow ?? []).join(",");
  const requestKey = [searchKey, formatsKey, neverShowKey].join("|");
  const [results, setResults] = useState<Results | null>(null);

  useEffect(() => {
    if (!searchKey || profileLoading) return;
    const controller = new AbortController();
    smartSearch(
      JSON.parse(searchKey),
      formatsKey.split(",") as TitleKind[],
      neverShowKey.split(",").filter(Boolean),
      controller.signal,
    )
      .then((data) => setResults({ key: requestKey, data, error: "" }))
      .catch((err) => {
        if (!isAbortError(err)) setResults({ key: requestKey, data: null, error: errorMessage(err) });
      });
    return () => controller.abort();
  }, [searchKey, formatsKey, neverShowKey, requestKey, profileLoading]);

  const current = results?.key === requestKey ? results : null;
  const titles = current?.data?.titles ?? [];
  const interpretation = current?.data?.interpretation ?? [];

  // The URL holds the filters and sort, so refresh, Back and shared links keep them.
  const filters = readFilters(params);
  const sort = readSort(params);
  const shown = sortTitles(filterTitles(titles, filters), sort);
  const entity = current?.data?.entity;

  function changeFilters(next: SearchFilters, nextSort: Sort) {
    setParams(writeFilters(params, next, nextSort));
  }

  function removeChip(key: string) {
    if (!search || "kind" in search) return;
    const next = new URLSearchParams(params);
    next.set("without", [...search.without, key].join(","));
    setParams(next);
  }

  return (
    <>
      <Navbar variant="app" />
      <main className="dashboard container">
        {entity ? (
          <SearchHeader entity={entity} count={titles.length} capped={current?.data?.capped ?? false} />
        ) : (
          <h1 className="dash-title">{search && "q" in search ? <>Results for “{search.q}”</> : "Search"}</h1>
        )}
        {!search ? (
          <p className="muted">
            Search titles, actors, studios or themes in the search bar above. Try{" "}
            {searchExamples(profile?.formats ?? ALL_FORMATS)
              .map((text) => `“${text}”`)
              .join(", ")}
            .
          </p>
        ) : !current ? (
          <p className="muted page-status">Searching…</p>
        ) : current.error ? (
          <p className="form-error" role="alert">Couldn't search: {current.error}</p>
        ) : (
          <>
            {"q" in search && <SearchChips chips={interpretation} onRemove={removeChip} />}
            {titles.length === 0 ? (
              <p className="muted page-status">
                No results for “{"q" in search ? search.q : (entity?.name ?? "this search")}”.
                {"q" in search && <> {NO_RESULTS_HINT}</>}
              </p>
            ) : (
              <>
                <SearchFilterBar
                  titles={titles}
                  shown={shown.length}
                  filters={filters}
                  sort={sort}
                  onChange={changeFilters}
                />
                {shown.length === 0 ? (
                  <p className="placeholder-box">No titles match these filters.</p>
                ) : (
                  <div className="card-grid">
                    {shown.map((title) => (
                      <TitleCard key={title.id} title={title} loggable={false}>
                        <div className="button-row">
                          <LogTitleButton title={title} />
                          <WatchlistButton titleId={title.id} />
                        </div>
                      </TitleCard>
                    ))}
                  </div>
                )}
                <JustWatchCredit titleIds={shown.map((t) => t.id)} />
              </>
            )}
          </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
