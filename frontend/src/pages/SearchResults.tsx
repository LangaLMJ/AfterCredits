import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import LogTitleButton from "../components/LogTitleButton";
import Navbar from "../components/Navbar";
import TitleCard from "../components/TitleCard";
import TmdbAttribution from "../components/TmdbAttribution";
import WatchlistButton from "../components/WatchlistButton";
import { isAbortError, searchTitles } from "../lib/api";
import { ALL_FORMATS, errorMessage } from "../lib/db";
import { useProfile } from "../lib/profile-context";
import type { Title, TitleKind } from "../mock/titles";

interface Results {
  key: string;
  titles: Title[];
  error: string;
}

export default function SearchResults() {
  const [params] = useSearchParams();
  const query = (params.get("q") ?? "").trim();
  const { profile, loading: profileLoading } = useProfile();
  const formatsKey = (profile?.formats ?? ALL_FORMATS).join(",");
  const requestKey = `${query}|${formatsKey}`;
  const [results, setResults] = useState<Results | null>(null);

  useEffect(() => {
    if (!query || profileLoading) return;
    const controller = new AbortController();
    searchTitles(query, formatsKey.split(",") as TitleKind[], controller.signal)
      .then((titles) => setResults({ key: `${query}|${formatsKey}`, titles, error: "" }))
      .catch((err) => {
        if (!isAbortError(err)) setResults({ key: `${query}|${formatsKey}`, titles: [], error: errorMessage(err) });
      });
    return () => controller.abort();
  }, [query, formatsKey, profileLoading]);

  const current = results?.key === requestKey ? results : null;

  return (
    <>
      <Navbar variant="app" />
      <main className="dashboard container">
        <h1 className="dash-title">{query ? <>Results for “{query}”</> : "Search"}</h1>
        {!query ? (
          <p className="muted">Type in the search bar above to find movies, series and anime.</p>
        ) : !current ? (
          <p className="muted page-status">Searching…</p>
        ) : current.error ? (
          <p className="form-error" role="alert">Couldn't search: {current.error}</p>
        ) : current.titles.length === 0 ? (
          <p className="muted page-status">No matches in your formats. Try a different search.</p>
        ) : (
          <>
            <p className="muted search-count">{current.titles.length} results</p>
            <div className="card-grid">
              {current.titles.map((title) => (
                <TitleCard key={title.id} title={title} loggable={false}>
                  <div className="button-row">
                    <LogTitleButton title={title} />
                    <WatchlistButton titleId={title.id} />
                  </div>
                </TitleCard>
              ))}
            </div>
          </>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
