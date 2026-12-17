import { createContext, useContext } from "react";
import type { LogEntry } from "./log";
import { useWatchlist } from "./watchlist-context";

export interface UserTitleStates {
  /** Latest log entry per title id ("movie-27205", "tv-1396"). */
  entries: Map<string, LogEntry>;
  loading: boolean;
}

export const UserTitleStateContext = createContext<UserTitleStates>({ entries: new Map(), loading: false });

export interface TitleState {
  /** The current log entry, or null if the user hasn't logged it. */
  entry: LogEntry | null;
  onWatchlist: boolean;
}

/** The latest log entry of every logged title. */
export function useTitleStates(): UserTitleStates {
  return useContext(UserTitleStateContext);
}

/** The user's state for one title, from memory (no request per title). */
export function useTitleState(titleId: string): TitleState {
  const { entries } = useTitleStates();
  const { ids } = useWatchlist();
  return { entry: entries.get(titleId) ?? null, onWatchlist: ids.has(titleId) };
}
