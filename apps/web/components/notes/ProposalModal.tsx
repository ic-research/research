"use client";

import { ArrowRightToLine } from "lucide-react";

import { Modal } from "@/components/ui/Modal";

/**
 * Reviews the AI's suggested continuation in a modal — never merged into the
 * note/article until the researcher explicitly accepts it (FR-008, FR-009;
 * constitution Principle II). Closing without accepting (Escape, backdrop,
 * or Discard) leaves the document untouched.
 */
export function ProposalModal({
  selectedPassage,
  suggestion,
  onAccept,
  onDiscard,
  busy,
}: {
  selectedPassage: string;
  suggestion: string;
  onAccept: () => void;
  onDiscard: () => void;
  busy: boolean;
}) {
  return (
    <Modal kicker="Suggestion" title="Review the continuation" onClose={onDiscard} size="xl">
      <p className="-mt-3 mb-4 text-sm text-muted-foreground">Not added until you accept it.</p>

      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Selected passage</p>
      <div className="mt-1.5 max-h-36 overflow-y-auto rounded-md border border-border bg-muted/40 px-3.5 py-3">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{selectedPassage}</p>
      </div>

      <div className="mt-4 flex items-center gap-1.5 text-ai">
        <ArrowRightToLine className="h-3.5 w-3.5" />
        <p className="text-xs font-medium uppercase tracking-wider">Suggested continuation</p>
      </div>
      <div className="mt-1.5 max-h-80 overflow-y-auto rounded-md border border-ai/40 bg-ai-muted px-3.5 py-3">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{suggestion}</p>
      </div>

      <div className="mt-5 flex items-center justify-end gap-2">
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
    </Modal>
  );
}
