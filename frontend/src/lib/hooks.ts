import { useCallback, useEffect, useState, type RefObject } from "react";
import { errorMessage } from "./db";

/** Calls `onOutside` when the user clicks or taps outside `ref` (while `enabled`). */
export function useClickOutside(ref: RefObject<HTMLElement | null>, onOutside: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    function handle(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    }
    document.addEventListener("pointerdown", handle);
    return () => document.removeEventListener("pointerdown", handle);
  }, [ref, onOutside, enabled]);
}

/** Calls `onEscape` when Esc is pressed (while `enabled`). */
export function useEscape(onEscape: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    function handle(e: KeyboardEvent) {
      if (e.key === "Escape") onEscape();
    }
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [onEscape, enabled]);
}

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/** Tracks saving / saved / error for a settings section. */
export function useSaveState() {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState("");

  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setStatus("saving");
    setError("");
    try {
      await action();
      setStatus("saved");
      return true;
    } catch (err) {
      setError(errorMessage(err));
      setStatus("error");
      return false;
    }
  }, []);

  return { status, error, run };
}
