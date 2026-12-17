import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, X } from "lucide-react";
import Poster from "./Poster";
import { useProviders } from "../lib/availability";
import { errorMessage } from "../lib/db";
import { useClickOutside, useEscape } from "../lib/hooks";
import { getNotifications, loadTitles, notificationMessage, timeAgo, type Notification } from "../lib/notifications";
import { useNotifications } from "../lib/notifications-context";
import { useProfile } from "../lib/profile-context";
import { titlePath } from "../lib/titles";
import { useToast } from "../lib/toast-context";
import type { Title } from "../mock/titles";

const MAX_BADGE = 9;

interface List {
  items: Notification[];
  titles: Map<string, Title>;
  hasMore: boolean;
  /** When it was loaded, for "2h ago". */
  loadedAt: number;
}

async function loadPage(previous?: List): Promise<List> {
  const { items, hasMore } = await getNotifications(previous?.items.at(-1));
  const known = previous?.titles ?? new Map<string, Title>();
  const titles = await loadTitles(items.map((n) => n.titleId).filter((id) => !known.has(id)));
  return {
    items: [...(previous?.items ?? []), ...items],
    titles: new Map([...known, ...titles]),
    hasMore,
    loadedAt: Date.now(),
  };
}

export default function NotificationBell() {
  const { unread, version, markRead } = useNotifications();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  // Names of streaming services, for "Now on Netflix". Only loaded when one is listed.
  const country = useProfile().profile?.country ?? "";
  const { byId: providers } = useProviders(open && list?.items.some((n) => n.providerId) ? country : "");
  const rootRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  /** Goes up with each fresh load, so a "Load more" from before it is dropped. */
  const loadId = useRef(0);

  const close = useCallback(() => setOpen(false), []);
  const closeToBell = useCallback(() => {
    setOpen(false);
    bellRef.current?.focus();
  }, []);
  useClickOutside(rootRef, close, open);
  useEscape(closeToBell, open);

  // Loads the first page each time it opens, and again if something new arrives meanwhile.
  useEffect(() => {
    if (!open) return;
    const id = ++loadId.current;
    loadPage()
      .then((page) => {
        if (id !== loadId.current) return;
        setList(page);
        setError("");
      })
      .catch((err) => id === loadId.current && setError(errorMessage(err)));
  }, [open, version]);

  async function loadMore() {
    if (!list) return;
    const id = loadId.current;
    setLoadingMore(true);
    try {
      const next = await loadPage(list);
      if (id !== loadId.current) return;
      // Keep what was marked as read while this was loading.
      setList((prev) => prev && { ...next, items: [...prev.items, ...next.items.slice(list.items.length)] });
      setError("");
    } catch (err) {
      if (id === loadId.current) setError(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  function read(target?: Notification) {
    const readAt = new Date().toISOString();
    const before = list;
    setList(
      (prev) =>
        prev && { ...prev, items: prev.items.map((n) => (!target || n.id === target.id ? { ...n, readAt: n.readAt ?? readAt } : n)) },
    );
    markRead(target?.id).catch((err) => {
      setList(before);
      showToast({ message: `Couldn't mark as read: ${errorMessage(err)}` });
    });
  }

  function openItem(n: Notification) {
    if (!n.readAt) read(n);
    close();
    const path = titlePath(n.titleId);
    if (path) navigate(path);
  }

  return (
    <div className="notifications" ref={rootRef}>
      <button
        ref={bellRef}
        type="button"
        className="icon-button notifications-bell"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Notifications, ${unread} unread`}
        onClick={() => setOpen((v) => !v)}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="notifications-badge" aria-hidden="true">
            {unread > MAX_BADGE ? `${MAX_BADGE}+` : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="notifications-panel" role="dialog" aria-label="Notifications">
          <div className="notifications-header">
            <h2>Notifications</h2>
            <button type="button" className="link-button" onClick={() => read()} disabled={unread === 0}>
              Mark all as read
            </button>
            <button type="button" className="icon-button notifications-close" aria-label="Close notifications" onClick={closeToBell}>
              <X size={18} />
            </button>
          </div>

          {list && list.items.length > 0 && (
            <ul className="notifications-list">
              {list.items.map((n) => {
                const title = list.titles.get(n.titleId);
                return (
                  <li key={n.id}>
                    <button type="button" className="notification" onClick={() => openItem(n)}>
                      {title ? <Poster title={title} className="poster-thumb" /> : <span className="poster poster-thumb" />}
                      <span className="search-result-info">
                        <span className="search-result-name">{title?.name ?? "A title you follow"}</span>
                        <span className="notification-message">{notificationMessage(n, n.providerId ? providers.get(n.providerId)?.name : undefined)}</span>
                        <span className="muted small">{timeAgo(n.createdAt, list.loadedAt)}</span>
                      </span>
                      {!n.readAt && (
                        <span className="notification-dot">
                          <span className="visually-hidden">Unread</span>
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {error ? (
            <p className="notifications-status form-error" role="alert">Couldn't load notifications: {error}</p>
          ) : !list ? (
            <p className="notifications-status muted">Loading…</p>
          ) : list.items.length === 0 ? (
            <p className="notifications-status muted">You're all caught up</p>
          ) : null}
          {list?.hasMore && (
            <button type="button" className="btn btn-ghost btn-sm notifications-more" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
