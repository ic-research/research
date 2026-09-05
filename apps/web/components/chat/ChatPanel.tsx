"use client";

import { useEffect, useState } from "react";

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

  return (
    <div className="flex h-full flex-col">
      <h2 className="mb-2 text-sm font-medium text-gray-700">Ask about this paper</h2>

      <div className="flex-1 space-y-3 overflow-y-auto">
        {history.map((turn) => (
          <div key={turn.id} className="space-y-1">
            <p className="text-sm font-medium text-gray-900">{turn.question}</p>
            <p className="text-sm text-gray-600">{turn.answer}</p>
          </div>
        ))}
        {pending && (
          <div className="space-y-1 opacity-60">
            <p className="text-sm font-medium text-gray-900">{pending.question}</p>
            <p className="text-sm text-gray-500">Thinking...</p>
          </div>
        )}
      </div>

      {error && (
        <div className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-700">
          {error}{" "}
          <button
            type="button"
            onClick={handleSubmit}
            className="font-medium underline hover:no-underline"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mt-2 flex gap-2">
        <textarea
          aria-label="chat-input"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Select text in the viewer, or type a question..."
          className="flex-1 resize-none rounded-md border border-gray-300 p-2 text-sm"
        />
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || !inputValue.trim()}
          className="self-end rounded-md bg-gray-900 px-4 py-2 text-sm text-white hover:bg-gray-700 disabled:opacity-50"
        >
          Ask
        </button>
      </div>
    </div>
  );
}
