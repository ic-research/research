"use client";

import { MoreVertical, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { DocumentDetailsDialog } from "@/components/library/DocumentDetailsDialog";
import { Modal } from "@/components/ui/Modal";
import { DocumentSummary, deleteDocument } from "@/lib/api";

const MENU_WIDTH = 176;

export function DocumentMenu({
  paper,
  onUpdated,
  onDeleted,
}: {
  paper: DocumentSummary;
  /** After "Edit details" saves: the paper as the API now has it. */
  onUpdated: (updated: DocumentSummary) => void;
  onDeleted: () => void;
}) {
  const documentId = paper.id;
  const title = paper.title;
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"details" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const estimatedHeight = 84;
      const fitsBelow = rect.bottom + 8 + estimatedHeight < window.innerHeight;
      const left = Math.min(
        Math.max(8, rect.right - MENU_WIDTH),
        window.innerWidth - MENU_WIDTH - 8,
      );
      setMenuPos({
        top: fitsBelow ? rect.bottom + 6 : rect.top - estimatedHeight - 6,
        left,
      });
    }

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

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteDocument(documentId);
      onDeleted();
      setDialog(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this paper.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Paper actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground ${
          open ? "bg-sidebar-accent text-foreground" : ""
        }`}
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      {open && menuPos && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          style={{ top: menuPos.top, left: menuPos.left, width: MENU_WIDTH }}
          className="fixed z-50 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-sm"
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent"
            onClick={() => {
              setOpen(false);
              setDialog("details");
            }}
          >
            <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
            Edit details
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              setOpen(false);
              setDialog("delete");
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>,
        document.body,
      )}

      {dialog === "details" && (
        <DocumentDetailsDialog
          paper={paper}
          onClose={() => setDialog(null)}
          onSaved={(updated) => {
            onUpdated(updated);
            setDialog(null);
          }}
        />
      )}

      {dialog === "delete" && (
        <Modal kicker="Project" title="Remove paper" onClose={() => !busy && setDialog(null)}>
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="text-foreground">{title}</span>
            <span className="mt-2 block">
              Chat, the search index, and highlighter marks for this paper are removed. Project notes and Write stay. This cannot be undone.
            </span>
          </p>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          <div className="mt-8 flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setDialog(null)}
              disabled={busy}
              className="rounded-md bg-primary/15 px-4 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-primary/25 disabled:opacity-50"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={() => void confirmDelete()}
              disabled={busy}
              className="rounded-md px-3 py-1.5 text-sm text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
            >
              {busy ? "Removing…" : "Remove"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
