import type { LogEntry } from "./log";

/** What changed in the log: a saved entry (applied straight away), or "something
 * changed" (undo, onboarding) which means reload. Undo says which entry it deleted. */
export type LogChange = { type: "saved"; entry: LogEntry } | { type: "changed"; deletedId?: number };

const listeners = new Set<(change: LogChange) => void>();

/** Subscribes to log changes. Returns the unsubscribe function. */
export function onLogChange(listener: (change: LogChange) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitLogChange(change: LogChange): void {
  listeners.forEach((listener) => listener(change));
}
