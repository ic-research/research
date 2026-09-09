"use client";

import { ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { ChatTurnRead, getChatHistory, streamChat } from "@/lib/api";

/** Optimistic local turn shown immediately on submit, before the real
 * ChatTurnRead (with a server id and status) comes back. */
interface PendingTurn {
  question: string;
  selectedText: string | null;
}

export function ChatPanel({
  documentId,
  inputValue,
  onInputChange,
}: {
  documentId: string;
  inputValue: string;
  onInputChange: (value: string) => void;
}) {
  const [history, setHistory] = useState<ChatTurnRead[]>([]);
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    getChatHistory(documentId)
      .then(setHistory)
      .catch(() => {
        /* history is a nice-to-have on load; the panel still works without it */
      });
  }, [documentId]);

  async function handleSubmit() {
    const question = inputValue.trim();
    if (!question || submitting) return;

    setSubmitting(true);
    setError(null);
    setPending({ question, selectedText: null });

    await streamChat(
      documentId,
      { question, selected_text: null },
      {
        onComplete: (data) => {
          setHistory((prev) => [
            ...prev,
            {
              id: data.chat_turn_id,
              question,
              selected_text: null,
              answer: data.answer,
              status: "complete",
              cited_chunk_ids: data.cited_chunk_ids,
              created_at: new Date().toISOString(),
            },
          ]);
          setPending(null);
          setSubmitting(false);
          onInputChange(""); // clear only on success — FR-011 preserves it on failure
        },
        onError: (data) => {
          setError(data.message);
          setPending(null);
          setSubmitting(false);
          // inputValue is intentionally left untouched (FR-011).
        },
      },
    );
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  }

  return (
    <div className="flex h-full flex-col">
      <h2 className="mb-3 text-sm font-medium text-foreground">Ask about this paper</h2>

      <div className="flex-1 space-y-4 overflow-y-auto pr-1">
        {history.length === 0 && !pending && (
          <p className="text-sm text-muted-foreground">
            Select text in the viewer, or type a question below.
          </p>
        )}
        {history.map((turn) => (
          <ChatTurnView key={turn.id} question={turn.question} answer={turn.answer} />
        ))}
        {pending && <ChatTurnView question={pending.question} answer={null} thinking />}
      </div>

      {error && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <span>{error}</span>
          <button
            type="button"
            onClick={handleSubmit}
            className="shrink-0 font-medium underline hover:no-underline"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mt-3 flex items-end gap-2 rounded-2xl border border-input bg-muted/40 p-2">
        <textarea
          aria-label="chat-input"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          placeholder="Select text in the viewer, or type a question..."
          className="max-h-40 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || !inputValue.trim()}
          aria-label="Send"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function ChatTurnView({
  question,
  answer,
  thinking,
}: {
  question: string;
  answer: string | null;
  thinking?: boolean;
}) {
  return (
    <div className="space-y-2">
      <p className="ml-auto max-w-[85%] w-fit rounded-2xl rounded-br-sm bg-primary/10 px-3 py-2 text-sm text-foreground">
        {question}
      </p>
      {thinking ? (
        <p className="text-sm text-muted-foreground">Thinking...</p>
      ) : (
        answer && (
          <div className="prose-chat max-w-[95%] rounded-2xl rounded-bl-sm border border-border bg-card px-3 py-2">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{answer}</ReactMarkdown>
          </div>
        )
      )}
    </div>
  );
}
