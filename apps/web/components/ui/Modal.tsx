"use client";

import { useEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

const MAX_WIDTH: Record<"md" | "lg" | "xl", string> = {
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
};

export function Modal({
  kicker,
  title,
  onClose,
  size = "md",
  children,
}: {
  kicker: string;
  title: string;
  onClose: () => void;
  size?: "md" | "lg" | "xl";
  children: ReactNode;
}) {
  const titleId = useId();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-6">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-background/75"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`animate-overlay-in relative w-full rounded-md border border-border bg-card px-7 py-6 shadow-2xl ${MAX_WIDTH[size]}`}
      >
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{kicker}</p>
        <h2 id={titleId} className="mt-1.5 mb-5 text-lg font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
