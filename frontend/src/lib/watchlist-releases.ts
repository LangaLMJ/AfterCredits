import { useCallback, useContext, useEffect, useState } from "react";
import { useNotifications } from "./notifications-context";
import { useProfile } from "./profile-context";
import { fetchReleases, readReleases, releaseFor, type Release, type ReleaseRow } from "./releases";
import { UserTitleStateContext } from "./user-title-state";
import { useWatchlist } from "./watchlist-context";

/** The user's watchlist with release dates for their country. */
export function useWatchlistReleases() {
  const { ids, loading: idsLoading } = useWatchlist();
  const { entries, loading: entriesLoading } = useContext(UserTitleStateContext);
  const { profile, loading: profileLoading } = useProfile();
  const { today, titlesVersion } = useNotifications();
  const [rows, setRows] = useState<Map<string, ReleaseRow> | null>(null);
  const country = profile?.country ?? "";

  // Only titles not started yet: anything watching, finished or dropped has moved on.
  const idList = [...ids].filter((id) => !entries.get(id)?.status);
  const idsKey = idList.join(",");

  // Cached dates first. NotificationsProvider keeps those fresh; only titles that have never
  // been looked up are fetched here.
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    const wanted = idsKey.split(",");
    const merge = (found: Map<string, ReleaseRow>) => !cancelled && setRows((prev) => new Map([...(prev ?? []), ...found]));
    (async () => {
      const cached = await readReleases(wanted);
      merge(cached);
      const missing = wanted.filter((id) => !cached.has(id));
      if (!cancelled && missing.length > 0) merge(await fetchReleases(missing));
    })().catch((err) => {
      console.warn("Couldn't load release dates", err);
      merge(new Map()); // the page still works, with each title's main date
    });
    return () => {
      cancelled = true;
    };
  }, [idsKey, titlesVersion]);

  const releaseOf = useCallback(
    (id: string): Release | null => {
      const row = rows?.get(id);
      return row ? releaseFor(row, country) : null;
    },
    [rows, country],
  );

  return {
    /** Most recently added first. */
    idList,
    /** null = not known yet. */
    releaseOf,
    /** The user's own date. */
    today,
    loading: idsLoading || entriesLoading || profileLoading || (idList.length > 0 && rows === null),
  };
}
