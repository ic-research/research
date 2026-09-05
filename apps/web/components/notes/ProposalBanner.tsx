"use client";

/**
 * Displays the AI's suggested continuation as a visually distinct proposal —
 * never merged into the note until the researcher explicitly accepts it
 * (FR-008, FR-009; constitution Principle II).
 */
export function ProposalBanner({
  suggestion,
  onAccept,
  onDiscard,
  busy,
}: {
  suggestion: string;
  onAccept: () => void;
  onDiscard: () => void;
  busy: boolean;
}) {
  return (
    <div className="rounded-md border border-dashed border-blue-400 bg-blue-50 p-3">
      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-blue-700">
        AI suggestion — not yet part of your note
      </p>
      <p className="mb-2 text-sm text-blue-900">{suggestion}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onAccept}
          disabled={busy}
          className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={busy}
          className="rounded-md border border-blue-300 px-3 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
        >
          Discard
        </button>
      </div>
    </div>
  );
}
