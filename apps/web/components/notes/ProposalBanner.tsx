"use client";

import { Sparkles } from "lucide-react";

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
    <div className="rounded-xl border border-dashed border-primary/50 bg-primary/5 p-3">
      <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-primary">
        <Sparkles className="h-3.5 w-3.5" />
        AI suggestion — not yet part of your note
      </p>
      <p className="mb-3 text-sm text-foreground">{suggestion}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onAccept}
          disabled={busy}
          className="rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={busy}
          className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          Discard
        </button>
      </div>
    </div>
  );
}
