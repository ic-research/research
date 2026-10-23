"use client";

import { FolderMinus, Library, MoreVertical, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { DocumentDetailsDialog } from "@/components/library/DocumentDetailsDialog";
import { useToast } from "@/components/toast/ToastProvider";
import { Modal } from "@/components/ui/Modal";
import { DocumentSummary, deleteDocument, listProjects, removeFromProject } from "@/lib/api";

const MENU_WIDTH = 208;
const ITEM =
  "flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * A paper's ⋯ menu inside a project (specs/014-paper-library, User Story 2):
 * Remove from project, the everyday choice, takes it out of this project
 * only. Delete from library… removes it everywhere, so it asks first and
 * names the projects that use it.
 */
export function DocumentMenu({
  paper,
  projectId,
  onUpdated,
  onDeleted,
}: {
  paper: DocumentSummary;
  /** The project it's shown in; without one, only Delete from library. */
  projectId?: string;
  /** After "Edit details" saves: the paper as the API now has it. */
  onUpdated: (updated: DocumentSummary) => void;
  /** It left this project, or the library. */
  onDeleted: () => void;
}) {
  const { showToast } = useToast();
  const documentId = paper.id;
  const title = paper.title;
  // Absent from papers read before spec 014; none, then.
  const projectIds = useMemo(() => paper.project_ids ?? [], [paper.project_ids]);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"details" | "delete" | null>(null);
  const [projects, setProjects] = useState<string[] | null>(null);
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
      const estimatedHeight = projectId ? 168 : 84;
      const fitsBelow = rect.bottom + 8 + estimatedHeight < window.innerHeight;
      // From the pill's left edge, over the paper, kept inside the window.
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - MENU_WIDTH - 8);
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
  }, [open, projectId]);

  // The projects named in the delete confirmation.
  useEffect(() => {
    if (dialog !== "delete" || projectIds.length === 0) return;
    let cancelled = false;
    listProjects()
      .then((all) => {
        if (cancelled) return;
        const titles = new Map(all.map((project) => [project.id, project.title]));
        setProjects(projectIds.map((id) => titles.get(id)).filter((t): t is string => !!t));
      })
      .catch(() => !cancelled && setProjects([]));
    return () => {
      cancelled = true;
    };
  }, [dialog, projectIds]);

  async function removeHere() {
    if (!projectId) return;
    setOpen(false);
    try {
      await removeFromProject(projectId, documentId);
      showToast(`Removed “${title}” from this project. It's still in your library.`, "success");
      onDeleted();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not remove this paper from the project.", "error");
    }
  }

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteDocument(documentId);
      showToast(`Deleted “${title}” from your library.`, "success");
      onDeleted();
      setDialog(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this paper.");
    } finally {
      setBusy(false);
    }
  }

  const inProjects = projectIds.length;
  const usedBy =
    inProjects === 0
      ? "It isn't in any project."
      : projects === null || projects.length !== inProjects
        ? `It's also removed from ${inProjects === 1 ? "the project" : `the ${inProjects} projects`} that use it.`
        : `It's also removed from ${joinNames(projects)}, ${
            inProjects === 1 ? "the project that uses it" : `the ${inProjects} projects that use it`
          }.`;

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

      {open &&
        menuPos &&
        createPortal(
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
              className={ITEM}
              onClick={() => {
                setOpen(false);
                setDialog("details");
              }}
            >
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
              Edit details
            </button>
            <Link
              href={`/library/${documentId}`}
              role="menuitem"
              className={ITEM}
              onClick={() => setOpen(false)}
            >
              <Library className="h-3.5 w-3.5 text-muted-foreground" />
              Open in library
            </Link>
            {projectId && (
              <button type="button" role="menuitem" className={ITEM} onClick={() => void removeHere()}>
                <FolderMinus className="h-3.5 w-3.5 text-muted-foreground" />
                Remove from project
              </button>
            )}
            <div role="separator" className="my-1 h-px bg-border" />
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-none"
              onClick={() => {
                setOpen(false);
                setError(null);
                setDialog("delete");
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete from library…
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
        <Modal kicker="Library" title="Delete paper" onClose={() => !busy && setDialog(null)}>
          <div className="text-sm leading-relaxed text-muted-foreground">
            <p className="font-serif text-[0.9375rem] text-foreground">{title}</p>
            <p className="mt-3">
              {usedBy} Its highlights and notes go with it. This can&rsquo;t be undone.
            </p>
            {projectId && (
              <p className="mt-2">To take it out of this project only, use Remove from project.</p>
            )}
          </div>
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
              {busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
