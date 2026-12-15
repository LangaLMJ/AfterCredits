import { useState, type MouseEvent } from "react";
import { Bookmark } from "lucide-react";
import { errorMessage } from "../lib/db";
import { useToast } from "../lib/toast-context";
import { useWatchlist } from "../lib/watchlist-context";

interface WatchlistButtonProps {
  titleId: string;
  compact?: boolean;
  /** Called on tap when adding, before it's saved. */
  onAdd?: () => void;
}

/** Bookmark toggle for the watchlist (saved in the watchlist table). */
export default function WatchlistButton({ titleId, compact = false, onAdd }: WatchlistButtonProps) {
  const { ids, add, remove } = useWatchlist();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const saved = ids.has(titleId);

  async function handleClick(e: MouseEvent) {
    e.stopPropagation();
    setBusy(true);
    if (!saved) onAdd?.();
    try {
      await (saved ? remove(titleId) : add(titleId));
    } catch (err) {
      showToast({ message: `Couldn't update your watchlist: ${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  }

  // Filled bookmark = on the watchlist; clicking again removes it.
  const label = saved ? "On watchlist (click to remove)" : "Add to watchlist";
  const tooltip = saved ? "On watchlist" : "Add to watchlist";
  const icon = <Bookmark size={16} fill={saved ? "currentColor" : "none"} />;

  if (compact) {
    return (
      <button
        type="button"
        className={`icon-button${saved ? " icon-button-done" : ""}`}
        onClick={handleClick}
        disabled={busy}
        aria-pressed={saved}
        aria-label={label}
        title={tooltip}
      >
        {icon}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`btn btn-sm btn-ghost${saved ? " watchlist-saved" : ""}`}
      onClick={handleClick}
      disabled={busy}
      aria-pressed={saved}
      title={tooltip}
    >
      {icon} {saved ? "On watchlist" : "Watchlist"}
    </button>
  );
}
