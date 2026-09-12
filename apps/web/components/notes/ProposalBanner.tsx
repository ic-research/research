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
    <div className="rounded-md border border-ai/40 bg-ai-muted px-4 py-3">
      <div className="mb-2.5 flex items-start gap-2">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-ai/10 text-ai">
          <Sparkles className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-ai">Suggestion</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Not in your note until you accept it.</p>
        </div>
      </div>
      <div className="max-h-40 overflow-y-auto rounded-md border border-border/70 bg-card px-3 py-2.5">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{suggestion}</p>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDiscard}
          disabled={busy}
          className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          Discard
        </button>
        <button
          type="button"
          onClick={onAccept}
          disabled={busy}
          className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          {busy ? "Adding…" : "Accept"}
        </button>
      </div>
    </div>
  );
}
