"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

const SAVED_FOR_MS = 1800;

/**
 * One detail of a paper, edited in place and saved on its own
 * (specs/014-paper-library, FR-012, T012). It reads as text until it's
 * clicked or focused; then leaving the field saves, Enter saves a one-line
 * field (Cmd/Ctrl+Enter a longer one), and Escape puts the value back. A
 * refusal keeps the field open with the reason under it.
 */
export function InlineField({
  label,
  value,
  display,
  placeholder,
  multiline = false,
  hint,
  inputMode,
  className = "",
  action,
  onSave,
}: {
  label: string;
  /** The text being edited. */
  value: string;
  /** How the value reads when not being edited; the value itself if absent. */
  display?: ReactNode;
  /** Shown, quieter, when there's no value. */
  placeholder: string;
  multiline?: boolean;
  /** Shown under the field while editing. */
  hint?: string;
  inputMode?: "numeric" | "text";
  /** Type for the value, both reading and editing. */
  className?: string;
  /** Beside the label, e.g. a link out. */
  action?: ReactNode;
  /** Saves the text; returns why it was refused, or null. */
  onSave: (text: string) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const fieldRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  // Refs, not state: Enter and the blur that follows can both arrive before
  // a re-render, and must not save twice.
  const inFlight = useRef(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const labelId = useId();
  const valueId = useId();
  const hintId = useId();

  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  function startEditing() {
    setDraft(value);
    setError(null);
    setEditing(true);
  }

  function cancel() {
    setDraft(value);
    setError(null);
    setEditing(false);
  }

  async function commit() {
    if (inFlight.current) return;
    if (draft === value) {
      setEditing(false);
      setError(null);
      return;
    }
    inFlight.current = true;
    setStatus("saving");
    const refusal = await onSave(draft);
    inFlight.current = false;
    if (refusal) {
      setStatus("idle");
      setError(refusal);
      fieldRef.current?.focus();
      return;
    }
    setError(null);
    setEditing(false);
    setStatus("saved");
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setStatus("idle"), SAVED_FOR_MS);
  }

  const fieldClass = `block w-full rounded-md border border-ring bg-background px-2 py-1.5 text-foreground placeholder:text-muted-foreground read-only:opacity-60 focus:outline-none ${className}`;
  const shared = {
    autoFocus: true,
    value: draft,
    placeholder,
    "aria-labelledby": labelId,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error || hint ? hintId : undefined,
    readOnly: status === "saving",
    onChange: (event: { target: { value: string } }) => {
      setDraft(event.target.value);
      setError(null);
    },
    onBlur: () => void commit(),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      } else if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void commit();
      }
    },
  };

  return (
    <div className="group/field">
      <div className="mb-1 flex min-h-5 items-center gap-1.5 px-2">
        <span id={labelId} className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        {action}
        <span aria-live="polite" className="ml-auto text-[0.6875rem] text-muted-foreground">
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : ""}
        </span>
      </div>
      {editing ? (
        multiline ? (
          <textarea
            ref={fieldRef}
            {...shared}
            rows={3}
            className={`${fieldClass} min-h-[4.5rem] resize-none [field-sizing:content]`}
          />
        ) : (
          <input ref={fieldRef} {...shared} inputMode={inputMode} className={fieldClass} />
        )
      ) : (
        <button
          type="button"
          aria-labelledby={`${labelId} ${valueId}`}
          title="Edit"
          onClick={startEditing}
          className={`block w-full rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-background/60 focus-visible:border-ring focus-visible:outline-none ${className} ${
            value ? "text-foreground" : "text-muted-foreground/80"
          }`}
        >
          <span id={valueId}>{value ? (display ?? value) : placeholder}</span>
        </button>
      )}
      {editing && (error || hint) && (
        <p
          id={hintId}
          role={error ? "alert" : undefined}
          className={`px-2 pt-1.5 text-xs leading-snug ${error ? "text-destructive" : "text-muted-foreground"}`}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
