"use client";

import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";

/**
 * Full-screen blocking overlay for an in-flight AI action (generate/extend/
 * evaluate). Portaled to document.body so it covers the whole app — sidebar
 * and other panels included — rather than displacing the panel it's called
 * from. Not dismissible: these actions can't be cancelled once started, so
 * unlike Modal there's no backdrop click / Escape handler. `icon` has no
 * default on purpose — pick one that names the actual action rather than
 * falling back to a generic "AI" glyph.
 */
export function BusyOverlay({
  kicker,
  body,
  label,
  icon: Icon,
}: {
  kicker: string;
  body: string;
  label: string;
  icon: LucideIcon;
}) {
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 p-6 backdrop-blur-md"
    >
      <div className="animate-overlay-in flex w-full max-w-sm flex-col items-center gap-4 rounded-lg border border-border bg-card px-8 py-8 text-center shadow-2xl">
        <span className="relative flex h-12 w-12 shrink-0 items-center justify-center">
          <span className="animate-overlay-pulse absolute inset-0 rounded-full bg-ai/20" />
          <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-ai/10">
            <Icon className="h-5 w-5 text-ai" />
          </span>
        </span>
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-ai">{kicker}</p>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="thinking-dot" />
          <span className="thinking-dot" />
          <span className="thinking-dot" />
        </div>
      </div>
    </div>,
    document.body,
  );
}
