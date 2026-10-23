"use client";

import { MoreVertical, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { Modal } from "@/components/ui/Modal";
import { deleteProject, renameProject } from "@/lib/api";

const MENU_WIDTH = 176;

export function ProjectMenu({
  projectId,
  title,
  onRenamed,
  onDeleted,
}: {
  projectId: string;
  title: string;
  onRenamed: (title: string) => void;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [draft, setDraft] = useState(title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => {
    if (dialog !== "rename") return;
    setDraft(title);
    setError(null);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [dialog, title]);

  async function saveRename(event: FormEvent) {
    event.preventDefault();
    const next = draft.trim();
    if (!next) {
      setError("Name cannot be empty.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await renameProject(projectId, next);
      onRenamed(updated.title);
      setDialog(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not rename this project.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteProject(projectId);
      onDeleted();
      setDialog(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this project.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Project actions"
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
              setDialog("rename");
            }}
          >
            <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
            Rename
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

      {dialog === "rename" && (
        <Modal kicker="Project" title="Rename" onClose={() => !busy && setDialog(null)} size="lg">
          <form onSubmit={saveRename}>
            <label className="block">
              <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Name
              </span>
              <input
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-relaxed text-foreground focus:border-ring focus:outline-none"
              />
            </label>
            {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
            <div className="mt-8 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialog(null)}
                disabled={busy}
                className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {dialog === "delete" && (
        <Modal kicker="Project" title="Remove project" onClose={() => !busy && setDialog(null)}>
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="text-foreground">{title}</span>
            <span className="mt-2 block">
              Its notes, chat and article are deleted. Its papers stay in your library and in
              any other project. This cannot be undone.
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
