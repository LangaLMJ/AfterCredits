import { createContext, useContext } from "react";

export interface ToastOptions {
  message: string;
  action?: { label: string; onClick: () => void };
}

export const ToastContext = createContext<{ showToast: (toast: ToastOptions) => void }>({
  showToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}
