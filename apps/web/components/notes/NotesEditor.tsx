"use client";

import { Sparkles } from "lucide-react";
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

export function NotesEditor({ documentId }: { documentId: string }) {
  const [noteId, setNoteId] = useState<string | null>(null);
  // The editor's own state is the source of truth for what's displayed — a
  // failed save must never revert or lose the researcher's in-progress text
  // (FR-005, research.md §3).
  const [content, setContent] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [proposal, setProposal] = useState<NoteProposalRead | null>(null);
  const [extendError, setExtendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    getNote(documentId).then((note) => {
      setNoteId(note.note_id);
      setContent(note.content);
      setProposal(note.pending_proposal);
      loadedRef.current = true;
    });
  }, [documentId]);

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
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-foreground">Your notes</h2>
        <button
          type="button"
          onClick={handleExtend}
          disabled={busy || !noteId}
          className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Extend selection
        </button>
      </div>

      <textarea
        ref={textareaRef}
        aria-label="notes-editor"
        value={content}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="Write your notes here — they save automatically."
        className="flex-1 resize-none rounded-xl border border-input bg-muted/40 p-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />

      {saveError && <p className="text-xs text-destructive">Not saved — will retry on your next edit.</p>}
      {extendError && <p className="text-xs text-destructive">{extendError}</p>}

      {proposal && (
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
