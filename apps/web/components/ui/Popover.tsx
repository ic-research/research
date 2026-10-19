"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const VIEWPORT_MARGIN = 8;
const GAP = 6;

type Placement = { top?: number; bottom?: number; left: number; maxHeight: number };

/**
 * A panel anchored under a trigger, portaled to document.body: the article
 * panel clips its descendants (`overflow-hidden`), so a panel positioned
 * inside it would be cut off. Positioned from the trigger's rect and kept
 * inside the viewport: below the trigger, or above it when there's more room
 * there, and never taller than the room it has. Closes on a click outside or
 * Escape, which also returns focus to the trigger.
 */
export function Popover({
  open,
  onClose,
  anchorRef,
  label,
  width,
  align = "end",
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
  /** Names the panel for assistive technology. */
  label: string;
  width: number;
  /** Which edge of the trigger the panel lines up with. */
  align?: "start" | "end";
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Placement | null>(null);

  // The panel renders hidden first, so its height is known before it's placed.
  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !panelRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const preferred = align === "end" ? rect.right - width : rect.left;
    const left = Math.min(Math.max(VIEWPORT_MARGIN, preferred), window.innerWidth - width - VIEWPORT_MARGIN);
    const below = window.innerHeight - rect.bottom - GAP - VIEWPORT_MARGIN;
    const above = rect.top - GAP - VIEWPORT_MARGIN;
    const height = panelRef.current.scrollHeight;
    // Above only when it doesn't fit below and there's more room above;
    // anchored by its bottom edge so it stays on the trigger as it shrinks.
    setPosition(
      height > below && above > below
        ? { bottom: window.innerHeight - rect.top + GAP, left, maxHeight: above }
        : { top: rect.bottom + GAP, left, maxHeight: below },
    );
  }, [open, anchorRef, align, width]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      onClose();
      anchorRef.current?.focus();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;
  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      style={
        position
          ? { top: position.top, bottom: position.bottom, left: position.left, width, maxHeight: position.maxHeight }
          : { top: 0, left: 0, width, visibility: "hidden" }
      }
      className="popover-panel fixed z-[60] overflow-y-auto rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.45)] print:hidden"
    >
      {children}
    </div>,
    document.body,
  );
}
