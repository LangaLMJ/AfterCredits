import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../lib/auth-context";
import { countUnread, deleteOldRead, markRead as saveRead } from "../lib/notifications";
import { NotificationsContext } from "../lib/notifications-context";
import { refreshFollowed } from "../lib/series";

const COUNT_EVERY_MS = 5 * 60 * 1000;
/** A tab left open refreshes again after this long (the backend's "older than 12 hours" rule). */
const REFRESH_EVERY_MS = 12 * 60 * 60 * 1000;

/** Once after sign-in: refreshes followed titles (which creates notifications) and clears old
 * ones. Then keeps the unread count up to date. Lives above the pages, so moving between them
 * doesn't repeat any of it. */
export default function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [unread, setUnread] = useState<{ userId: string; count: number } | null>(null);
  const [version, setVersion] = useState(0);
  const [seriesVersion, setSeriesVersion] = useState(0);
  const lastRefresh = useRef<{ userId: string; at: number } | null>(null);
  /** Only the newest count is used, so a slow older answer can't undo "mark as read". */
  const countRequest = useRef(0);

  const refreshCount = useCallback(async (forUser: string) => {
    const request = ++countRequest.current;
    try {
      const count = await countUnread();
      if (request === countRequest.current) setUnread({ userId: forUser, count });
    } catch (err) {
      console.warn("Couldn't load notifications", err);
    }
  }, []);

  useEffect(() => {
    if (!userId) {
      lastRefresh.current = null;
      return;
    }

    function update(forUser: string) {
      void refreshCount(forUser);
      const last = lastRefresh.current;
      if (last?.userId === forUser && Date.now() - last.at < REFRESH_EVERY_MS) return;
      lastRefresh.current = { userId: forUser, at: Date.now() };
      deleteOldRead().catch((err) => console.warn("Couldn't clear old notifications", err));
      refreshFollowed()
        .then(({ seriesChanged, notifications }) => {
          if (lastRefresh.current?.userId !== forUser) return; // signed out meanwhile
          if (seriesChanged) setSeriesVersion((v) => v + 1);
          if (notifications > 0) {
            setVersion((v) => v + 1);
            void refreshCount(forUser);
          }
        })
        .catch((err) => console.warn("Couldn't refresh followed titles", err));
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") update(userId);
    };
    update(userId);
    const timer = setInterval(() => update(userId), COUNT_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, refreshCount]);

  const markRead = useCallback(
    async (id?: number) => {
      if (!userId) return;
      countRequest.current++; // ignore counts read before this change
      setUnread((prev) => prev && { ...prev, count: id === undefined ? 0 : Math.max(prev.count - 1, 0) });
      try {
        await saveRead(id);
      } finally {
        void refreshCount(userId);
      }
    },
    [userId, refreshCount],
  );

  return (
    <NotificationsContext.Provider
      value={{ unread: unread && unread.userId === userId ? unread.count : 0, version, seriesVersion, markRead }}
    >
      {children}
    </NotificationsContext.Provider>
  );
}
