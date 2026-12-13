import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../lib/auth-context";
import { getLatestEntries, type LogEntry } from "../lib/log";
import { onLogChange } from "../lib/log-events";
import { UserTitleStateContext } from "../lib/user-title-state";

/** Loads the user's latest log entry per title once after sign-in, so every card,
 * search result and badge can show "Watching · S2 E5" without its own request.
 * Saves apply straight away; undo and onboarding trigger a quiet reload. */
export default function UserTitleStateProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [loaded, setLoaded] = useState<{ userId: string; entries: Map<string, LogEntry> } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getLatestEntries()
      .then((entries) => !cancelled && setLoaded({ userId, entries }))
      .catch((err) => {
        console.warn("Couldn't load your log state", err);
        if (!cancelled) setLoaded((prev) => prev ?? { userId, entries: new Map() });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, reloadKey]);

  useEffect(
    () =>
      onLogChange((change) => {
        if (change.type === "saved") {
          const { entry } = change;
          setLoaded((prev) => {
            if (!prev) return prev;
            const entries = new Map(prev.entries);
            entries.set(entry.titleId, entry);
            return { ...prev, entries };
          });
        } else {
          setReloadKey((k) => k + 1);
        }
      }),
    [],
  );

  const current = loaded && loaded.userId === userId ? loaded : null;
  return (
    <UserTitleStateContext.Provider
      value={{ entries: current?.entries ?? new Map(), loading: Boolean(userId) && !current }}
    >
      {children}
    </UserTitleStateContext.Provider>
  );
}
