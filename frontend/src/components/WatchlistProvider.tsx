import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../lib/auth-context";
import { onLogChange } from "../lib/log-events";
import { useToast } from "../lib/toast-context";
import { addToWatchlist, getWatchlistIds, removeFromWatchlist } from "../lib/watchlist";
import { WatchlistContext } from "../lib/watchlist-context";

/** Keeps the signed-in user's watchlist ids in one place so every bookmark button stays in sync. */
export default function WatchlistProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [loaded, setLoaded] = useState<{ userId: string; ids: Set<string> } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getWatchlistIds()
      .then((ids) => !cancelled && setLoaded({ userId, ids: new Set(ids) }))
      .catch((err) => {
        console.warn("Couldn't load watchlist", err);
        if (!cancelled) setLoaded({ userId, ids: new Set() });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const change = useCallback((titleId: string, present: boolean) => {
    setLoaded((prev) => {
      if (!prev) return prev;
      const ids = new Set(prev.ids);
      if (present) ids.add(titleId);
      else ids.delete(titleId);
      return { ...prev, ids };
    });
  }, []);

  const add = useCallback(
    async (titleId: string) => {
      change(titleId, true);
      try {
        await addToWatchlist(titleId);
      } catch (err) {
        change(titleId, false);
        throw err;
      }
    },
    [change],
  );

  const remove = useCallback(
    async (titleId: string) => {
      change(titleId, false);
      try {
        await removeFromWatchlist(titleId);
      } catch (err) {
        change(titleId, true);
        throw err;
      }
    },
    [change],
  );

  // Logging a title as Watching, Finished or Dropped takes it off the watchlist.
  const { showToast } = useToast();
  const idsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    idsRef.current = loaded?.ids ?? new Set();
  }, [loaded]);
  useEffect(
    () =>
      onLogChange((change) => {
        if (change.type !== "saved" || !change.entry.status) return;
        const { titleId } = change.entry;
        if (!idsRef.current.has(titleId)) return;
        remove(titleId)
          .then(() => showToast({ message: "Moved from watchlist" }))
          .catch((err) => console.warn("Couldn't update the watchlist", err));
      }),
    [remove, showToast],
  );

  const current = loaded && loaded.userId === userId ? loaded : null;

  return (
    <WatchlistContext.Provider
      value={{ ids: current?.ids ?? new Set(), loading: Boolean(userId) && !current, add, remove }}
    >
      {children}
    </WatchlistContext.Provider>
  );
}
