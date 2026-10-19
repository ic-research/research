"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const VIEWPORT_MARGIN = 8;

/**
 * A panel anchored under a trigger, portaled to document.body: the article
 * panel clips its descendants (`overflow-hidden`), so a panel positioned
 * inside it would be cut off. Positioned from the trigger's rect and kept
 * inside the viewport. Closes on a click outside or Escape, which also
 * returns focus to the trigger.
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
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const preferred = align === "end" ? rect.right - width : rect.left;
    const left = Math.min(Math.max(VIEWPORT_MARGIN, preferred), window.innerWidth - width - VIEWPORT_MARGIN);
    setPosition({ top: rect.bottom + 6, left });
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

  if (!open || !position) return null;
  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      style={{ top: position.top, left: position.left, width }}
      className="popover-panel fixed z-[60] rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.45)] print:hidden"
    >
      {children}
    </div>,
    document.body,
  );
}
