import { useContext, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import LogTitleButton from "../components/LogTitleButton";
import Navbar from "../components/Navbar";
import TitleCard from "../components/TitleCard";
import TmdbAttribution from "../components/TmdbAttribution";
import { errorMessage } from "../lib/db";
import { airingSoonDate, formatAirDate, loadSeriesInfo, type SeriesInfo } from "../lib/series";
import { resolveTitles } from "../lib/titles";
import { useToast } from "../lib/toast-context";
import { UserTitleStateContext } from "../lib/user-title-state";
import { useWatchlist } from "../lib/watchlist-context";
import type { Title } from "../mock/titles";

export default function Watchlist() {
  const { ids, loading, remove } = useWatchlist();
  const { showToast } = useToast();
  const [titles, setTitles] = useState<Map<string, Title>>(new Map());
  const [error, setError] = useState("");
  const [series, setSeries] = useState<Map<string, SeriesInfo>>(new Map());
  const { entries } = useContext(UserTitleStateContext);
  // Only titles not started yet: anything watching, finished or dropped has moved on.
  const idList = [...ids].filter((id) => !entries.get(id)?.status);
  const idsKey = idList.join(",");

  // Look up any titles we haven't loaded yet.
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    resolveTitles(idsKey.split(","))
      .then((found) => !cancelled && setTitles((prev) => new Map([...prev, ...found])))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    // Premiere dates for series, for "Airing soon".
    loadSeriesInfo(idsKey.split(","))
      .then((info) => !cancelled && setSeries(info))
      .catch((err) => console.warn("Couldn't load series info", err));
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
          <div className="card-grid">
            {visible.map((title) => {
              const premiere = airingSoonDate(series.get(title.id));
              return (
                <TitleCard key={title.id} title={title} loggable={false}>
                  {premiere && <span className="airing-soon">Airing soon · {formatAirDate(premiere)}</span>}
                  <div className="button-row">
                    <LogTitleButton title={title} />
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleRemove(title)}>
                      <Trash2 size={15} /> Remove
                    </button>
                  </div>
                </TitleCard>
              );
            })}
          </div>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
