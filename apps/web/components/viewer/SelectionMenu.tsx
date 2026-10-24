"use client";

import { MessageSquare, PenLine } from "lucide-react";
import { createPortal } from "react-dom";

export const SELECTION_MENU_WIDTH = 176;

export function menuPositionForRange(range: Range): { top: number; left: number } | null {
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
  const last = rects[rects.length - 1];
  if (!last) return null;
  const placeLeft = last.right + 8 + SELECTION_MENU_WIDTH > window.innerWidth - 8;
  return {
    top: last.top,
    left: placeLeft ? last.left - SELECTION_MENU_WIDTH - 8 : last.right + 8,
  };
}

export function SelectionMenu({
  top,
  left,
  onAddToChat,
  onAddToNotes,
}: {
  top: number;
  left: number;
  /** Absent where there's no Chat (a paper's own screen, spec 014). */
  onAddToChat?: () => void;
  onAddToNotes: () => void;
}) {
  const clampedLeft = Math.min(
    Math.max(8, left),
    Math.max(8, window.innerWidth - SELECTION_MENU_WIDTH - 8),
  );
  const clampedTop = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - 88));

  return createPortal(
    <div
      role="menu"
      aria-label="Selection"
      style={{ top: clampedTop, left: clampedLeft, width: SELECTION_MENU_WIDTH }}
      className="fixed z-50 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-sm"
      onMouseDown={(event) => event.preventDefault()}
    >
      {onAddToChat && (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent"
          onClick={onAddToChat}
        >
          <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
          Add to chat
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent"
        onClick={onAddToNotes}
      >
        <PenLine className="h-3.5 w-3.5 text-muted-foreground" />
        Add to notes
      </button>
    </div>,
    document.body,
  );
}
