"use client";

import { useEffect, useRef, useState } from "react";

import { toNotePassage } from "@/components/notes/NotesEditor";
import { useToast } from "@/components/toast/ToastProvider";
import { API_BASE_URL, getPaperNote, putPaperNote } from "@/lib/api";

// As project notes do (spec 003): saved this long after the last keystroke.
const AUTOSAVE_DEBOUNCE_MS = 750;

/**
 * A paper's own notes (specs/014-paper-library, User Story 5, FR-013): one
 * set per paper, the same wherever it's opened, saved as you write. A save
 * still waiting when the tab or the page is left goes at once.
 */
export function PaperNotes({
  documentId,
  append,
  onAppended,
}: {
  documentId: string;
  /** A passage chosen in the paper to add, once (T018). */
  append?: { id: number; text: string } | null;
  /** The passage is in the notes and on its way to being saved. */
  onAppended?: (id: number) => void;
}) {
  const { showToast } = useToast();
  const [content, setContent] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [loadFailed, setLoadFailed] = useState(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  // A passage added from the paper: the text to save at once, and which one.
  const [appended, setAppended] = useState<{ id: number; content: string } | null>(null);

  // Once the notes have loaded, the passage goes at their end, cleaned as a
  // project's quotes are; adjusted during render, as React advises.
  if (append && content !== null && append.id !== appended?.id) {
    const block = toNotePassage(append.text);
    const next = content.trim() ? `${content.replace(/\s+$/, "")}\n\n${block}\n` : `${block}\n`;
    setContent(next);
    setAppended({ id: append.id, content: next });
  }

  useEffect(() => {
    let cancelled = false;
    getPaperNote(documentId)
      .then((note) => !cancelled && setContent(note.content))
      .catch(() => !cancelled && setLoadFailed(true));
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  // Leaving the tab, the paper or the page doesn't lose the last words.
  useEffect(() => {
    function flushOnLeave() {
      if (pending.current === null) return;
      void fetch(`${API_BASE_URL}/api/documents/${documentId}/note`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: pending.current }),
        keepalive: true,
      });
    }
    window.addEventListener("pagehide", flushOnLeave);
    return () => {
      window.removeEventListener("pagehide", flushOnLeave);
      window.clearTimeout(timer.current);
      if (pending.current !== null) void putPaperNote(documentId, pending.current).catch(() => {});
    };
  }, [documentId]);

  useEffect(() => {
    if (!appended) return;
    pending.current = appended.content;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(appended.content), 0);
    onAppended?.(appended.id);
    // save and onAppended change every render; the passage is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appended]);

  async function save(value: string) {
    setStatus("saving");
    try {
      await putPaperNote(documentId, value);
      if (pending.current === value) pending.current = null;
      setStatus("saved");
    } catch {
      setStatus("failed");
      showToast("Notes not saved. They'll be tried again on your next edit.", "error");
    }
  }

  function handleChange(value: string) {
    setContent(value);
    pending.current = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(value), AUTOSAVE_DEBOUNCE_MS);
  }

  if (loadFailed) {
    return (
      <p className="px-2 text-sm text-destructive">Could not load this paper&rsquo;s notes.</p>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-baseline justify-between px-1">
        <p className="text-xs text-muted-foreground">
          Kept with the paper, the same in every project.
        </p>
        <span aria-live="polite" className="text-[0.6875rem] text-muted-foreground">
          {status === "saving"
            ? "Saving…"
            : status === "saved"
              ? "Saved"
              : status === "failed"
                ? "Not saved"
                : ""}
        </span>
      </div>
      <textarea
        aria-label="Notes on this paper"
        value={content ?? ""}
        readOnly={content === null}
        onChange={(event) => handleChange(event.target.value)}
        placeholder={
          content === null
            ? "Loading…"
            : "What this paper argues, what to check, what it changes for you."
        }
        className="min-h-[16rem] flex-1 resize-none rounded-md border border-input bg-muted/40 p-3 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />
    </div>
  );
}
