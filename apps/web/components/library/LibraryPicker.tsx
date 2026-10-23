"use client";

import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { DocumentSummary, LibraryPaper, addPapersToProject, getLibrary } from "@/lib/api";
import { authorsLine, searchPapers, sortPapers } from "@/lib/library";

/**
 * The Add paper dialog's From your library tab (specs/014-paper-library,
 * User Story 2): papers already in the library, and not yet in this
 * project, checked and added as they are. Nothing is uploaded or processed
 * again.
 */
export function LibraryPicker({
  projectId,
  onAdded,
  onCancel,
}: {
  projectId: string;
  onAdded: (documents: DocumentSummary[]) => void;
  onCancel: () => void;
}) {
  const [papers, setPapers] = useState<LibraryPaper[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLibrary()
      .then((library) => !cancelled && setPapers(library.papers))
      .catch(() => !cancelled && setLoadError(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const available = useMemo(
    () => (papers ?? []).filter((paper) => !paper.project_ids.includes(projectId)),
    [papers, projectId],
  );
  const shown = useMemo(
    () => sortPapers(searchPapers(available, query), "added"),
    [available, query],
  );

  function toggle(id: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function add() {
    // In the order they're listed.
    const ids = available.filter((paper) => chosen.has(paper.id)).map((paper) => paper.id);
    if (ids.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      onAdded(await addPapersToProject(projectId, ids));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add these papers.");
    } finally {
      setBusy(false);
    }
  }

  const footer = (
    <div className="mt-6 flex items-center justify-end gap-2">
      {chosen.size > 0 && (
        <span className="mr-auto text-xs tabular-nums text-muted-foreground">
          {chosen.size} chosen
        </span>
      )}
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={() => void add()}
        disabled={busy || chosen.size === 0}
        className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {busy ? "Adding…" : chosen.size > 1 ? `Add ${chosen.size} papers` : "Add paper"}
      </button>
    </div>
  );

  if (loadError) {
    return (
      <>
        <p className="text-sm text-destructive">Could not load your library.</p>
        {footer}
      </>
    );
  }
  if (papers === null) {
    return (
      <>
        <p className="py-8 text-center text-sm text-muted-foreground">Loading your library…</p>
        {footer}
      </>
    );
  }
  if (available.length === 0) {
    return (
      <>
        <p className="py-8 text-center text-sm leading-relaxed text-muted-foreground">
          {papers.length === 0
            ? "Your library is empty. Upload a paper or paste a link instead."
            : "Every paper in your library is already in this project."}
        </p>
        {footer}
      </>
    );
  }

  return (
    <>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          autoFocus
          aria-label="Search your library"
          placeholder="Title, author or venue"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
      </div>
      <ul
        aria-label="Papers in your library"
        className="mt-3 max-h-[22rem] overflow-y-auto rounded-md border border-border"
      >
        {shown.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">
            No papers match &ldquo;{query.trim()}&rdquo;.
          </li>
        )}
        {shown.map((paper) => {
          const details = [authorsLine(paper.authors), paper.year ? String(paper.year) : ""]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={paper.id} className="border-b border-border/70 last:border-b-0">
              <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50">
                <input
                  type="checkbox"
                  checked={chosen.has(paper.id)}
                  onChange={() => toggle(paper.id)}
                  className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer accent-[rgb(var(--primary))]"
                />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-serif text-[0.9375rem] font-medium leading-snug text-foreground">
                    {paper.title}
                  </span>
                  {(details || paper.ingestion_status !== "ready") && (
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {[
                        details,
                        paper.ingestion_status === "processing" ? "Processing" : null,
                        paper.ingestion_status === "failed" ? "Couldn’t be processed" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      {footer}
    </>
  );
}
