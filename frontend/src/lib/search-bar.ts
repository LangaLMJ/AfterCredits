const listeners = new Set<() => void>();

/** Calls `listener` when something asks for the search bar. Returns the unsubscribe function. */
export function onOpenSearch(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Puts the cursor in the navbar search, or opens the search overlay on mobile. */
export function openSearch(): void {
  listeners.forEach((listener) => listener());
}
