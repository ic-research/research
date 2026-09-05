"use client";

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
        className="text-xs font-medium text-gray-500 hover:text-gray-800"
      >
        Revise this section
      </button>
    );
  }

  return (
    <div className="mt-1 flex flex-col gap-1">
      <input
        type="text"
        value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        placeholder="Optional instruction, e.g. 'make this shorter'"
        className="rounded-md border border-gray-300 p-1 text-xs"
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
          className="rounded-md bg-gray-900 px-2 py-1 text-xs text-white hover:bg-gray-700 disabled:opacity-50"
        >
          Submit
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-xs text-gray-500 hover:text-gray-800"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
