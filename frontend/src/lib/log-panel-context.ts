import { createContext, useContext } from "react";
import type { WatchStatus } from "../mock/titles";
import type { Title } from "../mock/titles";

export type PanelChoice = WatchStatus | "want";

export interface LogPanelState {
  /** Opens the panel for a title, optionally on a given step (e.g. "finished"). */
  openLogPanel: (title: Title, options?: { initialChoice?: PanelChoice }) => void;
  /** Goes up whenever the log changes (save or undo), so pages can refetch. */
  logVersion: number;
  bumpLogVersion: () => void;
}

export const LogPanelContext = createContext<LogPanelState>({
  openLogPanel: () => {},
  logVersion: 0,
  bumpLogVersion: () => {},
});

export function useLogPanel() {
  return useContext(LogPanelContext);
}
