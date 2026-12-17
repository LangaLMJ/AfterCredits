import { createContext, useContext } from "react";
import { localToday } from "./releases";

export interface NotificationsState {
  unread: number;
  /** Goes up when new notifications were created, so an open list can reload. */
  version: number;
  /** Goes up when the background TMDB refresh brings new episode data or release dates. */
  titlesVersion: number;
  /** The user's date (YYYY-MM-DD). Shared, so a release reaches the bell and the watchlist together. */
  today: string;
  /** Marks one notification as read, or all of them. Updates the count straight away. */
  markRead: (id?: number) => Promise<void>;
}

export const NotificationsContext = createContext<NotificationsState>({
  unread: 0,
  version: 0,
  titlesVersion: 0,
  today: localToday(),
  markRead: async () => {},
});

export function useNotifications(): NotificationsState {
  return useContext(NotificationsContext);
}
