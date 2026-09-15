"use client";

import { Wand2 } from "lucide-react";
import { useState } from "react";

/** Per-section "Revise" action with an optional free-text instruction
 * (FR-012). Only this one section is ever affected by the request. */
export function SectionReviseControl({
  onRevise,
  busy,
  revising = false,
}: {
  onRevise: (instruction: string | null) => void;
  busy: boolean;
  revising?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");

  if (revising) {
    return (
      <div className="mt-2 flex flex-col gap-2">
        <button
          type="button"
          disabled
          aria-label="Revise this section"
          className="inline-flex w-fit items-center gap-1.5 rounded-md bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground disabled:opacity-50"
        >
          <Wand2 className="h-3.5 w-3.5 text-primary" />
          Revising…
        </button>
        <div
          role="status"
          aria-live="polite"
          aria-label="Revising section"
          className="rounded-md border border-ai/40 bg-ai-muted px-4 py-3"
        >
          <p className="text-xs font-medium uppercase tracking-wider text-ai">Revising</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Rewriting this section only. The rest of the article stays as it is.
          </p>
          <div className="mt-3 inline-flex items-center gap-1">
            <span className="thinking-dot" />
            <span className="thinking-dot" />
            <span className="thinking-dot" />
          </div>
        </div>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={busy}
        aria-label="Revise this section"
        className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/25 disabled:opacity-50"
      >
        <Wand2 className="h-3.5 w-3.5 text-primary" />
        Revise
      </button>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      <input
        type="text"
        value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        placeholder="Optional instruction, e.g. 'make this shorter'"
        className="rounded-md border border-input bg-muted/40 px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-md px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onRevise(instruction.trim() || null);
            setOpen(false);
            setInstruction("");
          }}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          <Wand2 className="h-3.5 w-3.5" />
          Submit
        </button>
      </div>
    </div>
  );
}
