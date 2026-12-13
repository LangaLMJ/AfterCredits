import { createContext, useContext } from "react";

export interface WatchlistState {
  ids: Set<string>;
  loading: boolean;
  add: (titleId: string) => Promise<void>;
  remove: (titleId: string) => Promise<void>;
}

export const WatchlistContext = createContext<WatchlistState>({
  ids: new Set(),
  loading: false,
  add: async () => {},
  remove: async () => {},
});

export function useWatchlist() {
  return useContext(WatchlistContext);
}
