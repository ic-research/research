"use client";

import { useEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Modal({
  kicker,
  title,
  onClose,
  wide = false,
  children,
}: {
  kicker: string;
  title: string;
  onClose: () => void;
  wide?: boolean;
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
        className={`relative w-full rounded-md border border-border bg-card px-7 py-6 ${
          wide ? "max-w-lg" : "max-w-md"
        }`}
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
