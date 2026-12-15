import { createContext, useContext } from "react";

/** How long Undo stays available after a title leaves the recommendations. */
export const REMOVAL_TOAST_MS = 5000;

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  message: string;
  action?: ToastAction;
  secondaryAction?: ToastAction;
  /** Defaults to 6 seconds. */
  durationMs?: number;
}

export const ToastContext = createContext<{ showToast: (toast: ToastOptions) => void }>({
  showToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}
