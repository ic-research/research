"use client";

import { Wand2 } from "lucide-react";
import { useState } from "react";

/** Per-section "Revise" action with an optional free-text instruction
 * (FR-012). Only this one section is ever affected by the request. */
export function SectionReviseControl({
  onRevise,
  busy,
}: {
  onRevise: (instruction: string | null) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <Wand2 className="h-3 w-3" />
        Revise this section
      </button>
    );
  }

  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <input
        type="text"
        value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        placeholder="Optional instruction, e.g. 'make this shorter'"
        className="rounded-lg border border-input bg-muted/40 px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onRevise(instruction.trim() || null);
            setOpen(false);
            setInstruction("");
          }}
          className="rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          Submit
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-full px-3 py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
