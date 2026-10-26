"use client";

import { useState } from "react";

import { ImportError, cancelImport } from "@/lib/api";

/** Cancel, then a second step that says what cancelling does: the entry
 * under way finishes, the rest never start, and papers added stay. */
export function CancelImport({
  importId,
  onCancelled,
  compact = false,
}: {
  importId: string;
  onCancelled: () => void;
  /** In the library's strip: smaller buttons, the question on one line. */
  compact?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const size = compact ? "h-7 px-2 text-[0.8125rem]" : "h-8 px-3 text-sm";

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await cancelImport(importId);
    } catch (err) {
      // Finished meanwhile: there's nothing left to cancel.
      if (!(err instanceof ImportError) || err.code !== "already_finished") {
        setError(err instanceof Error ? err.message : "Couldn’t cancel the import.");
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    setAsking(false);
    onCancelled();
  }

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className={`inline-flex items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${size}`}
      >
        Cancel
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label="Cancel the import"
      className="flex flex-wrap items-center gap-x-2 gap-y-1"
    >
      <span className={`text-muted-foreground ${compact ? "text-[0.8125rem]" : "text-sm"}`}>
        {error ?? "Stop after the entry under way? Papers added so far stay."}
      </span>
      <button
        type="button"
        autoFocus
        disabled={busy}
        onClick={() => void cancel()}
        className={`inline-flex items-center rounded-md bg-destructive font-medium text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 ${size}`}
      >
        {busy ? "Stopping…" : "Stop import"}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => setAsking(false)}
        className={`inline-flex items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${size}`}
      >
        Keep importing
      </button>
    </div>
  );
}
