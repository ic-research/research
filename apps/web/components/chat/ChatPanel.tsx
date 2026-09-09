"use client";

import { ArrowUp, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

import { prepareChatMarkdown } from "@/lib/chatMarkdown";

import {
  API_BASE_URL,
  ChatTurnRead,
  getChatHistory,
  streamChat,
} from "@/lib/api";

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES = 8;
const INPUT_MIN_PX = 56;
const INPUT_MAX_PX = 160;

/** Optimistic local turn shown immediately on submit, before the real
 * ChatTurnRead (with a server id and status) comes back. */
interface PendingTurn {
  question: string;
  imageSrcs: string[];
}

function resolveMediaUrl(url: string): string {
  if (url.startsWith("http") || url.startsWith("blob:")) return url;
  return `${API_BASE_URL}${url}`;
}

function acceptImageFile(file: File): string | null {
  const type = file.type === "image/jpg" ? "image/jpeg" : file.type;
  if (!ALLOWED_IMAGE_TYPES.has(type)) return "Use a PNG, JPEG, WebP, or GIF image.";
  if (file.size > MAX_IMAGE_BYTES) return "Images must be 4MB or smaller.";
  return null;
}

function fileToBase64(file: File): Promise<{ image_base64: string; image_media_type: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve({
        image_base64: comma >= 0 ? result.slice(comma + 1) : result,
        image_media_type: file.type === "image/jpg" ? "image/jpeg" : file.type || "image/png",
      });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ChatPanel({
  documentId,
  inputValue,
  onInputChange,
  attachedImages,
  onAttachedImagesChange,
}: {
  documentId: string;
  inputValue: string;
  onInputChange: (value: string) => void;
  attachedImages: File[];
  onAttachedImagesChange: (files: File[]) => void;
}) {
  const [history, setHistory] = useState<ChatTurnRead[]>([]);
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    getChatHistory(documentId)
      .then(setHistory)
      .catch(() => {
        /* history is a nice-to-have on load; the panel still works without it */
      });
  }, [documentId]);

  useEffect(() => {
    const urls = attachedImages.map((file) => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [attachedImages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!inputValue) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, INPUT_MIN_PX), INPUT_MAX_PX)}px`;
  }, [inputValue]);

  function attachFiles(files: File[]) {
    if (files.length === 0) return;
    for (const file of files) {
      const message = acceptImageFile(file);
      if (message) {
        setError(message);
        return;
      }
    }
    const room = MAX_IMAGES - attachedImages.length;
    if (room <= 0) {
      setError(`You can attach up to ${MAX_IMAGES} images.`);
      return;
    }
    setError(null);
    onAttachedImagesChange([...attachedImages, ...files.slice(0, room)]);
  }

  async function handleSubmit() {
    const question = inputValue.trim();
    if ((!question && attachedImages.length === 0) || submitting) return;

    setSubmitting(true);
    setError(null);
    setPending({ question, imageSrcs: previewUrls });

    const images = await Promise.all(attachedImages.map(fileToBase64));

    await streamChat(
      documentId,
      { question, selected_text: null, images },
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
              image_urls: attachedImages.map(
                (_, index) =>
                  `/api/documents/${documentId}/chat/${data.chat_turn_id}/image/${index}`,
              ),
            },
          ]);
          setPending(null);
          setSubmitting(false);
          onInputChange("");
          onAttachedImagesChange([]);
        },
        onError: (data) => {
          setError(data.message);
          setPending(null);
          setSubmitting(false);
          // inputValue and attached images are intentionally left untouched (FR-011).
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

  function handlePaste(e: React.ClipboardEvent) {
    const files = [...e.clipboardData.items]
      .filter((item) => item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (files.length === 0) return;
    attachFiles(files);
  }

  const canSend = Boolean(inputValue.trim() || attachedImages.length) && !submitting;

  return (
    <div className="flex h-full flex-col">
      <h2 className="mb-3 text-sm font-medium text-foreground">Ask about this paper</h2>

      <div className="flex-1 space-y-4 overflow-y-auto pr-1">
        {history.length === 0 && !pending && (
          <p className="text-sm text-muted-foreground">
            Select text, capture a region, or attach a figure, then ask a question.
          </p>
        )}
        {history.map((turn) => (
          <ChatTurnView
            key={turn.id}
            question={turn.question}
            answer={turn.answer}
            imageSrcs={(turn.image_urls ?? []).map(resolveMediaUrl)}
          />
        ))}
        {pending && (
          <ChatTurnView
            question={pending.question}
            answer={null}
            imageSrcs={pending.imageSrcs}
            thinking
          />
        )}
      </div>

      {error && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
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

      <div
        className="mt-3 rounded-md border border-input bg-muted/40 p-2"
        onPaste={handlePaste}
      >
        {previewUrls.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {previewUrls.map((url, index) => (
              <div
                key={`${url}-${index}`}
                className={
                  previewUrls.length === 1
                    ? "relative w-fit max-w-full"
                    : "relative h-16 w-16 shrink-0"
                }
              >
                <img
                  src={url}
                  alt={`Attached excerpt ${index + 1}`}
                  className={
                    previewUrls.length === 1
                      ? "max-h-36 max-w-full rounded-md border border-border object-contain"
                      : "h-16 w-16 rounded-md border border-border object-cover"
                  }
                />
                <button
                  type="button"
                  onClick={() =>
                    onAttachedImagesChange(attachedImages.filter((_, i) => i !== index))
                  }
                  aria-label={`Remove image ${index + 1}`}
                  className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-md bg-card text-muted-foreground shadow-sm hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            aria-label="Attach image"
            className="hidden"
            onChange={(e) => {
              attachFiles([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Upload image"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <textarea
            ref={textareaRef}
            aria-label="chat-input"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder="Ask a question, or attach a figure / equation..."
            className="min-h-[3.5rem] max-h-40 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-2 text-sm leading-5 text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSend}
            aria-label="Send"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function ChatTurnView({
  question,
  answer,
  imageSrcs,
  thinking,
}: {
  question: string;
  answer: string | null;
  imageSrcs: string[];
  thinking?: boolean;
}) {
  return (
    <div className="space-y-2">
      <div className="ml-auto max-w-[85%] w-fit rounded-md bg-primary/10 px-3 py-2 text-sm text-foreground">
        {imageSrcs.length > 0 && (
          <div
            className={`flex flex-wrap ${imageSrcs.length === 1 ? "justify-start" : "justify-end"} gap-1.5 ${question ? "mb-2" : ""}`}
          >
            {imageSrcs.map((src, index) => (
              <img
                key={`${src}-${index}`}
                src={src}
                alt={`Attached excerpt ${index + 1}`}
                className={
                  imageSrcs.length === 1
                    ? "max-h-56 w-full max-w-[18rem] rounded-md bg-card object-contain"
                    : "h-20 w-20 rounded-md object-cover"
                }
              />
            ))}
          </div>
        )}
        {question ? <p>{question}</p> : null}
      </div>
      {thinking ? (
        <p className="text-sm text-muted-foreground">Thinking...</p>
      ) : (
        answer && (
          <div className="prose-chat max-w-[95%] rounded-md border border-ai/40 bg-card px-3 py-2">
            <ReactMarkdown
              remarkPlugins={[remarkMath, remarkGfm]}
              rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: "ignore" }]]}
            >
              {prepareChatMarkdown(answer)}
            </ReactMarkdown>
          </div>
        )
      )}
    </div>
  );
}
