import { createContext, useContext } from "react";

export interface NotificationsState {
  unread: number;
  /** Goes up when new notifications were created, so an open list can reload. */
  version: number;
  /** Goes up when the background TMDB refresh brings new episode data. */
  seriesVersion: number;
  /** Marks one notification as read, or all of them. Updates the count straight away. */
  markRead: (id?: number) => Promise<void>;
}

export const NotificationsContext = createContext<NotificationsState>({
  unread: 0,
  version: 0,
  seriesVersion: 0,
  markRead: async () => {},
});

export function useNotifications(): NotificationsState {
  return useContext(NotificationsContext);
}
