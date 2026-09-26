"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";

import { EvaluationRead } from "@/lib/api";

/** Shows the evaluation report's gap/claim lists and overall assessment, with
 * a clear banner when it's about a version of the article that's since
 * changed (FR-011) — the report itself is never deleted or hidden, just
 * flagged (research.md §2). */
export function EvaluationPanel({ evaluation }: { evaluation: EvaluationRead }) {
  // Absent on reports (and test fixtures) written before citations existed.
  const uncited = evaluation.uncited_claims ?? [];
  const hasIssues =
    evaluation.coverage_gaps.length > 0 || evaluation.unsupported_claims.length > 0 || uncited.length > 0;

  return (
    <div
      className={`rounded-md border p-3 ${
        hasIssues ? "border-warning bg-warning/10" : "border-success bg-success/10"
      }`}
    >
      {evaluation.stale && (
        <p className="mb-2 flex items-center gap-1.5 rounded-md bg-warning/10 px-2 py-1.5 text-xs font-medium text-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          This evaluation is about an earlier version of the article — re-run it to check the current
          draft.
        </p>
      )}

      <p className="mb-2 text-sm text-foreground">{evaluation.overall_assessment}</p>

      {!hasIssues && (
        <p className="flex items-center gap-1.5 text-xs text-success">
          <CheckCircle2 className="h-3.5 w-3.5" />
          No coverage gaps, unsupported claims, or uncited claims found.
        </p>
      )}

      {evaluation.coverage_gaps.length > 0 && (
        <div className="mb-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Coverage gaps
          </p>
          <ul className="list-inside list-disc text-sm text-foreground">
            {evaluation.coverage_gaps.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      {evaluation.unsupported_claims.length > 0 && (
        <div className="mb-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Unsupported claims
          </p>
          <ul className="list-inside list-disc text-sm text-foreground">
            {evaluation.unsupported_claims.map((claim, i) => (
              <li key={i}>{claim}</li>
            ))}
          </ul>
        </div>
      )}

      {uncited.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Claims without a citation
          </p>
          <ul className="list-inside list-disc text-sm text-foreground">
            {uncited.map((claim, i) => (
              <li key={i}>{claim}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
