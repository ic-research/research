"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Modal } from "@/components/ui/Modal";
import { DocumentSummary, updateDocumentDetails } from "@/lib/api";
import { authorsToText, parseAuthorsText } from "@/lib/authors";

const FIELD =
  "w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-relaxed text-foreground focus:border-ring focus:outline-none";
const LABEL = "mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground";

/**
 * A paper's title, authors and year, which author-year citations are built
 * from (specs/011-author-year-citations, User Story 3). Replaces Rename: the
 * title is one of the details. Only fields that changed are sent, so a
 * rename never marks a paper's unknown authors as "none listed".
 */
export function DocumentDetailsDialog({
  paper,
  onClose,
  onSaved,
}: {
  paper: DocumentSummary;
  onClose: () => void;
  onSaved: (updated: DocumentSummary) => void;
}) {
  const initialAuthors = authorsToText(paper.authors);
  const initialYear = paper.year == null ? "" : String(paper.year);
  const [title, setTitle] = useState(paper.title);
  const [authors, setAuthors] = useState(initialAuthors);
  const [year, setYear] = useState(initialYear);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const hintId = useId();

  useEffect(() => {
    const frame = requestAnimationFrame(() => titleRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    const changes: Parameters<typeof updateDocumentDetails>[1] = {};

    const nextTitle = title.trim();
    if (!nextTitle) {
      setError("Name cannot be empty.");
      return;
    }
    if (nextTitle !== paper.title) changes.title = nextTitle;

    if (authors !== initialAuthors) {
      const parsed = parseAuthorsText(authors);
      if ("error" in parsed) {
        setError(parsed.error);
        return;
      }
      changes.authors = parsed.authors;
    }

    if (year.trim() !== initialYear) {
      const text = year.trim();
      if (text && !/^\d+$/.test(text)) {
        setError("Year must be a number, like 2017.");
        return;
      }
      changes.year = text ? Number(text) : null;
    }

    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(await updateDocumentDetails(paper.id, changes));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this paper's details.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal kicker="Paper" title="Edit details" onClose={() => !busy && onClose()} size="lg">
      <form onSubmit={save} className="flex flex-col gap-5">
        <label className="block">
          <span className={LABEL}>Name</span>
          <input ref={titleRef} value={title} onChange={(event) => setTitle(event.target.value)} className={FIELD} />
        </label>
        <div>
          {/* The hint is outside the label so it describes the field rather
              than becoming part of its name. */}
          <label className="block">
            <span className={LABEL}>Authors</span>
            <textarea
              value={authors}
              onChange={(event) => setAuthors(event.target.value)}
              rows={5}
              aria-describedby={hintId}
              placeholder={"Vaswani, Ashish\nShazeer, Noam\nWorld Health Organization"}
              className={`${FIELD} resize-y`}
            />
          </label>
          <p id={hintId} className="mt-1.5 text-xs text-muted-foreground">
            One per line, in the paper&apos;s order: Family, Given. An organization&apos;s name has no comma.
          </p>
        </div>
        <label className="block w-32">
          <span className={LABEL}>Year</span>
          <input
            value={year}
            onChange={(event) => setYear(event.target.value)}
            inputMode="numeric"
            placeholder="2017"
            className={FIELD}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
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
  );
}
