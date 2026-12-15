import { useCallback, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { ToastContext, type ToastOptions } from "../lib/toast-context";

const TOAST_MS = 6000;

interface Toast extends ToastOptions {
  id: number;
}

/** One toast at a time, bottom of the screen; a new one replaces the old. */
export default function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);

  const showToast = useCallback((options: ToastOptions) => setToast({ ...options, id: Date.now() }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.durationMs ?? TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div className="toast" key={toast.id}>
            <span>{toast.message}</span>
            {[toast.action, toast.secondaryAction].map(
              (action) =>
                action && (
                  <button
                    key={action.label}
                    type="button"
                    className="toast-action"
                    onClick={() => {
                      action.onClick();
                      setToast(null);
                    }}
                  >
                    {action.label}
                  </button>
                ),
            )}
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => setToast(null)}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
