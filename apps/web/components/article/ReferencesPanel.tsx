"use client";

import { BookOpen } from "lucide-react";

import { CitationReference } from "@/lib/api";

/** Lists every citation attach_citations() (or a manual insert, later)
 * attached to the article, resolving each document_id to a title via the
 * project's own document list — the reference itself only stores the id
 * (specs/007-citations-references). */
export function ReferencesPanel({
  references,
  documentTitle,
}: {
  references: CitationReference[];
  documentTitle: (documentId: string) => string;
}) {
  if (references.length === 0) return null;

  const sorted = [...references].sort((a, b) => a.number - b.number);

  return (
    <div className="rounded-md border border-border bg-card p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <BookOpen className="h-3.5 w-3.5" />
        References
      </p>
      <ol className="space-y-1 text-sm">
        {sorted.map((reference) => (
          <li key={reference.number} className="flex gap-2">
            <span className="shrink-0 font-medium text-ai">[{reference.number}]</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {documentTitle(reference.document_id)} — p. {reference.page}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
