import { createContext, useContext } from "react";

export interface WatchlistState {
  /** Most recently added first. */
  ids: Set<string>;
  loading: boolean;
  /** Goes up each time an added title has been saved. */
  savedVersion: number;
  add: (titleId: string) => Promise<void>;
  remove: (titleId: string) => Promise<void>;
}

export const WatchlistContext = createContext<WatchlistState>({
  ids: new Set(),
  loading: false,
  savedVersion: 0,
  add: async () => {},
  remove: async () => {},
});

export function useWatchlist() {
  return useContext(WatchlistContext);
}
