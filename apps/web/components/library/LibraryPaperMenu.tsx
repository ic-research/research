"use client";

import { Ellipsis, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Modal } from "@/components/ui/Modal";
import { Popover } from "@/components/ui/Popover";
import { LibraryPaper, deleteDocument, listProjects } from "@/lib/api";

const MENU_WIDTH = 176;

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A library row's ⋯ menu (specs/014-paper-library, T010). Delete removes the
 * paper everywhere, so the confirmation names the projects that use it. */
export function LibraryPaperMenu({
  paper,
  onDeleted,
}: {
  paper: LibraryPaper;
  onDeleted: (id: string) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [projects, setProjects] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirming || paper.project_ids.length === 0) return;
    let cancelled = false;
    listProjects()
      .then((all) => {
        if (cancelled) return;
        const titles = new Map(all.map((project) => [project.id, project.title]));
        setProjects(paper.project_ids.map((id) => titles.get(id)).filter((t): t is string => !!t));
      })
      .catch(() => !cancelled && setProjects([]));
    return () => {
      cancelled = true;
    };
  }, [confirming, paper.project_ids]);

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteDocument(paper.id);
      setConfirming(false);
      onDeleted(paper.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this paper.");
    } finally {
      setBusy(false);
    }
  }

  const inProjects = paper.project_ids.length;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Actions for ${paper.title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,opacity] duration-150 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100 ${
          open ? "bg-accent text-foreground [@media(hover:hover)]:opacity-100" : ""
        }`}
      >
        <Ellipsis className="h-4 w-4" />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={buttonRef}
        label="Paper actions"
        width={MENU_WIDTH}
      >
        <div role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setError(null);
              setConfirming(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-none"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete…
          </button>
        </div>
      </Popover>

      {confirming && (
        <Modal kicker="Library" title="Delete paper" onClose={() => !busy && setConfirming(false)}>
          <div className="text-sm leading-relaxed text-muted-foreground">
            <p className="font-serif text-[0.9375rem] text-foreground">{paper.title}</p>
            <p className="mt-3">
              {inProjects === 0
                ? "It isn't in any project."
                : projects === null
                  ? `It's also removed from ${inProjects === 1 ? "the project" : `the ${inProjects} projects`} that use it.`
                  : `It's also removed from ${joinNames(projects)}, ${
                      inProjects === 1
                        ? "the project that uses it"
                        : `the ${inProjects} projects that use it`
                    }.`}{" "}
              Its highlights and notes go with it. This can&rsquo;t be undone.
            </p>
          </div>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          <div className="mt-8 flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setConfirming(false)}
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
