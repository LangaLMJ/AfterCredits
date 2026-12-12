import { useState, type MouseEvent } from "react";
import { Bookmark, BookmarkCheck } from "lucide-react";

/**
 * Bookmark toggle for the watchlist.
 * TODO: there's no watchlist table yet, so this only remembers the choice until the page reloads.
 * Add a watchlist table (or a 'planned' watch_log status) and save it there.
 */
export default function WatchlistButton({ compact = false }: { compact?: boolean }) {
  const [saved, setSaved] = useState(false);

  function handleClick(e: MouseEvent) {
    e.stopPropagation();
    setSaved((v) => !v);
  }

  const label = saved ? "On your watchlist (not saved yet)" : "Add to watchlist";
  const icon = saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />;

  if (compact) {
    return (
      <button
        type="button"
        className={`icon-button${saved ? " icon-button-done" : ""}`}
        onClick={handleClick}
        aria-pressed={saved}
        aria-label={label}
        title={label}
      >
        {icon}
      </button>
    );
  }
  return (
    <button type="button" className="btn btn-sm btn-ghost" onClick={handleClick} aria-pressed={saved}>
      {icon} {saved ? "On watchlist" : "Watchlist"}
    </button>
  );
}
