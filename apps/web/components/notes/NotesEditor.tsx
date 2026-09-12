"use client";

import { CircleHelp, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  ExtendError,
  NoteProposalRead,
  acceptProposal,
  discardProposal,
  extendNote,
  getNote,
  patchNote,
} from "@/lib/api";
import { ProposalBanner } from "@/components/notes/ProposalBanner";

const AUTOSAVE_DEBOUNCE_MS = 750;

function toNotePassage(text: string) {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((para) =>
      para
        .replace(/-\s*\n\s*/g, "")
        .replace(/\s*\n\s*/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export function NotesEditor({
  documentId,
  quoteToAppend,
  onQuoteConsumed,
}: {
  documentId: string;
  quoteToAppend?: string | null;
  onQuoteConsumed?: () => void;
}) {
  const [noteId, setNoteId] = useState<string | null>(null);
  // The editor's own state is the source of truth for what's displayed — a
  // failed save must never revert or lose the researcher's in-progress text
  // (FR-005, research.md §3).
  const [content, setContent] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [proposal, setProposal] = useState<NoteProposalRead | null>(null);
  const [extendError, setExtendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [extending, setExtending] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);
  const appendedQuoteRef = useRef<string | null>(null);

  useEffect(() => {
    getNote(documentId).then((note) => {
      setNoteId(note.note_id);
      setContent(note.content);
      setProposal(note.pending_proposal);
      loadedRef.current = true;
    });
  }, [documentId]);

  useEffect(() => {
    if (!quoteToAppend) {
      appendedQuoteRef.current = null;
      return;
    }
    if (!noteId || !loadedRef.current) return;
    if (appendedQuoteRef.current === quoteToAppend) return;
    appendedQuoteRef.current = quoteToAppend;
    const block = toNotePassage(quoteToAppend);
    setContent((prev) => {
      const next = prev.trim() ? `${prev.replace(/\s+$/, "")}\n\n${block}\n` : `${block}\n`;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        patchNote(noteId, next)
          .then(() => setSaveError(false))
          .catch(() => setSaveError(true));
      }, AUTOSAVE_DEBOUNCE_MS);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.scrollTop = el.scrollHeight;
      });
      return next;
    });
    onQuoteConsumed?.();
  }, [quoteToAppend, noteId, onQuoteConsumed]);

  function handleChange(value: string) {
    setContent(value);

    if (!loadedRef.current || !noteId) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      patchNote(noteId, value)
        .then(() => setSaveError(false))
        .catch(() => setSaveError(true)); // text stays in the editor either way
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  async function handleExtend() {
    // Read live from the DOM rather than a cached "select" event — the value
    // survives the textarea losing focus to this button, but a stale event
    // handler might not (see the note-extend e2e test for the failure mode).
    const el = textareaRef.current;
    const start = el?.selectionStart ?? 0;
    const end = el?.selectionEnd ?? 0;

    if (!noteId || start === end) {
      setExtendError("Select a passage in your note first.");
      return;
    }

    setBusy(true);
    setExtending(true);
    setExtendError(null);
    try {
      const result = await extendNote(noteId, {
        selected_passage: content.slice(start, end),
        selection_start: start,
        selection_end: end,
      });
      setProposal(result);
    } catch (err) {
      setExtendError(err instanceof ExtendError ? err.message : "The extender failed to respond.");
    } finally {
      setBusy(false);
      setExtending(false);
    }
  }

  async function handleAccept() {
    if (!noteId) return;
    setBusy(true);
    try {
      const note = await acceptProposal(noteId);
      setContent(note.content);
      setProposal(null);
      setExtendError(null);
    } catch (err) {
      setExtendError(err instanceof ExtendError ? err.message : "Could not accept the suggestion.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscard() {
    if (!noteId) return;
    setBusy(true);
    await discardProposal(noteId);
    setProposal(null);
    setBusy(false);
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">Your notes</h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Extend selection"
            onClick={handleExtend}
            disabled={busy || !noteId}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/25 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            {extending ? "Extending…" : "Extend"}
          </button>
          <span className="group relative">
            <button
              type="button"
              aria-label="How Extend works"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <CircleHelp className="h-3.5 w-3.5" />
            </button>
            <span
              role="tooltip"
              className="pointer-events-none absolute right-0 top-full z-20 mt-1.5 hidden w-56 rounded-md border border-border bg-popover px-3 py-2 text-xs leading-relaxed text-popover-foreground shadow-sm group-hover:block group-focus-within:block"
            >
              Highlight a passage in these notes, then Extend. The draft stays separate until you
              accept it.
            </span>
          </span>
        </div>
      </div>

      <textarea
        ref={textareaRef}
        aria-label="notes-editor"
        value={content}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="Write your notes here — they save automatically."
        className="flex-1 resize-none rounded-md border border-input bg-muted/40 p-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />

      {saveError && <p className="text-xs text-destructive">Not saved — will retry on your next edit.</p>}
      {extendError && <p className="text-xs text-destructive">{extendError}</p>}

      {extending && (
        <div
          role="status"
          aria-live="polite"
          aria-label="Extending selection"
          className="rounded-md border border-ai/40 bg-ai-muted px-4 py-3"
        >
          <p className="text-xs font-medium uppercase tracking-wider text-ai">Extending</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Drafting a continuation of the selected passage.</p>
          <div className="mt-3 inline-flex items-center gap-1">
            <span className="thinking-dot" />
            <span className="thinking-dot" />
            <span className="thinking-dot" />
          </div>
        </div>
      )}

      {proposal && !extending && (
        <ProposalBanner
          suggestion={proposal.suggestion}
          onAccept={handleAccept}
          onDiscard={handleDiscard}
          busy={busy}
        />
      )}
    </div>
  );
}
