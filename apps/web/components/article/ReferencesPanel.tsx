"use client";

import { BookOpen, PencilLine } from "lucide-react";

import type { CitationStyle, ReferenceEntry } from "@/lib/api";

/**
 * The article's References, already formatted by the API for its style
 * (specs/011-author-year-citations, FR-009): one entry per cited paper,
 * alphabetical, in author-year; one per number, in order, in numbered.
 * An entry missing authors or year says so and offers to fix it.
 */
export function ReferencesPanel({
  entries,
  style,
  onEditDetails,
}: {
  entries: ReferenceEntry[];
  style: CitationStyle;
  onEditDetails?: (documentId: string) => void;
}) {
  if (entries.length === 0) return null;

  return (
    <section aria-label="References" className="references-panel rounded-md border border-border bg-card p-3">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <BookOpen aria-hidden className="h-3.5 w-3.5" />
        References
      </h3>
      <ol className="space-y-1.5 text-sm">
        {entries.map((entry) => (
          <li
            key={entry.key}
            data-document-id={entry.document_id}
            className="flex gap-2"
          >
            {entry.label && <span className="shrink-0 font-medium text-ai">{entry.label}</span>}
            {/* Author-year entries hang, as reference lists do. */}
            <span
              className={`min-w-0 flex-1 break-words ${style === "author_year" ? "pl-4 -indent-4" : ""} ${
                entry.removed ? "italic text-muted-foreground" : "text-foreground"
              }`}
            >
              {entry.text}
              {entry.link && (
                <>
                  {" "}
                  <a
                    href={entry.link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    {entry.link.label}
                  </a>
                </>
              )}
              {entry.page != null && <span className="text-muted-foreground"> (p. {entry.page})</span>}
              {entry.missing_details && !entry.removed && (
                <span className="ml-2 inline-flex items-center gap-1.5 indent-0 align-middle print:hidden">
                  <span className="text-xs text-muted-foreground">Missing author or year</span>
                  {onEditDetails && (
                    <button
                      type="button"
                      onClick={() => onEditDetails(entry.document_id)}
                      className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2 py-0.5 text-xs font-medium text-foreground hover:bg-primary/25"
                    >
                      <PencilLine aria-hidden className="h-3 w-3" />
                      Add details
                    </button>
                  )}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
