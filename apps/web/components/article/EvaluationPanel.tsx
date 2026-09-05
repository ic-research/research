"use client";

import { EvaluationRead } from "@/lib/api";

/** Shows the evaluation report's gap/claim lists and overall assessment, with
 * a clear banner when it's about a version of the article that's since
 * changed (FR-011) — the report itself is never deleted or hidden, just
 * flagged (research.md §2). */
export function EvaluationPanel({ evaluation }: { evaluation: EvaluationRead }) {
  const hasIssues = evaluation.coverage_gaps.length > 0 || evaluation.unsupported_claims.length > 0;

  return (
    <div className="rounded-md border border-gray-200 p-3">
      {evaluation.stale && (
        <p className="mb-2 rounded-md bg-yellow-50 p-2 text-xs font-medium text-yellow-800">
          This evaluation is about an earlier version of the article — re-run it to check the current draft.
        </p>
      )}

      <p className="mb-2 text-sm text-gray-800">{evaluation.overall_assessment}</p>

      {!hasIssues && (
        <p className="text-xs text-green-700">No coverage gaps or unsupported claims found.</p>
      )}

      {evaluation.coverage_gaps.length > 0 && (
        <div className="mb-2">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Coverage gaps</p>
          <ul className="list-inside list-disc text-sm text-gray-700">
            {evaluation.coverage_gaps.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      {evaluation.unsupported_claims.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Unsupported claims</p>
          <ul className="list-inside list-disc text-sm text-gray-700">
            {evaluation.unsupported_claims.map((claim, i) => (
              <li key={i}>{claim}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
