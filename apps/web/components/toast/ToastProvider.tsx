"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type ToastVariant = "error" | "success" | "info";

interface ToastEntry {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const AUTO_DISMISS_MS = 5000;

const VARIANT_STYLE: Record<ToastVariant, { icon: LucideIcon; classes: string; iconClass: string }> = {
  error: { icon: AlertCircle, classes: "border-destructive/40 bg-destructive/10", iconClass: "text-destructive" },
  success: { icon: CheckCircle2, classes: "border-success/40 bg-success/10", iconClass: "text-success" },
  info: { icon: Info, classes: "border-ai/40 bg-ai-muted", iconClass: "text-ai" },
};

/**
 * App-wide toast host — mounted once in app/layout.tsx. Any component calls
 * useToast().showToast(...) to surface a transient, non-blocking message in
 * the bottom-right corner instead of an inline error string in its own layout.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = "error") => {
      const id = nextId.current++;
      setToasts((current) => [...current, { id, message, variant }]);
      setTimeout(() => dismiss(id), AUTO_DISMISS_MS);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="assertive"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-end gap-2 px-4"
      >
        {toasts.map((toast) => {
          const { icon: Icon, classes, iconClass } = VARIANT_STYLE[toast.variant];
          return (
            <div
              key={toast.id}
              role="status"
              className={`animate-toast-in pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-md border px-3.5 py-3 shadow-lg ${classes}`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`} />
              <p className="flex-1 text-sm text-foreground">{toast.message}</p>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss"
                className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a ToastProvider");
  return ctx;
}
