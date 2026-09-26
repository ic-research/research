"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, Printer } from "lucide-react";

import { ActionButton } from "@/components/ui/ActionButton";
import type { ExportFormat } from "@/lib/api";

const MENU_WIDTH = 160;
const VIEWPORT_MARGIN = 8;

/**
 * Portaled to document.body (like Modal/BusyOverlay) rather than positioned
 * with CSS `absolute` inside the article panel — that panel has
 * `overflow-hidden`, which clips an absolutely-positioned descendant no
 * matter its z-index. Position is computed from the trigger button's own
 * rect instead, and clamped so it can't run off either edge of the viewport.
 */
export function ExportMenu({
  disabled,
  onExport,
}: {
  disabled?: boolean;
  onExport: (format: ExportFormat | "pdf") => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function toggle() {
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      const left = Math.min(rect.left, window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN);
      setPosition({ top: rect.bottom + 4, left: Math.max(VIEWPORT_MARGIN, left) });
    }
    setOpen((o) => !o);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(format: ExportFormat | "pdf") {
    setOpen(false);
    onExport(format);
  }

  return (
    <div ref={buttonRef}>
      <ActionButton icon={Download} label="Export" tone="default" onClick={toggle} disabled={disabled} />
      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            style={{ top: position.top, left: position.left, width: MENU_WIDTH }}
            className="fixed z-[60] rounded-md border border-border bg-card py-1 shadow-lg"
          >
            <button
              type="button"
              onClick={() => choose("pdf")}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground hover:bg-accent"
            >
              <Printer className="h-3.5 w-3.5 text-muted-foreground" />
              PDF (Print)
            </button>
            <button
              type="button"
              onClick={() => choose("docx")}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground hover:bg-accent"
            >
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              Word (.docx)
            </button>
            <button
              type="button"
              onClick={() => choose("md")}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-foreground hover:bg-accent"
            >
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              Markdown (.md)
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
