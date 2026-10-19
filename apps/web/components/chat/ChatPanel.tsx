"use client";

import { AlertTriangle, ArrowUp, Paperclip, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

import { prepareChatMarkdown } from "@/lib/chatMarkdown";
import { SelectionMenu, menuPositionForRange } from "@/components/viewer/SelectionMenu";

import {
  API_BASE_URL,
  ChatTurnRead,
  getChatHistory,
  getProviderSettings,
  streamChat,
} from "@/lib/api";

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES = 8;
const INPUT_MIN_PX = 56;
const INPUT_MAX_PX = 160;

/** The model Chat runs on, and whether it reads images (null: unknown). */
interface ChatModel {
  label: string;
  acceptsImages: boolean | null;
}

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
  projectId,
  focusedDocumentId,
  inputValue,
  onInputChange,
  attachedImages,
  onAttachedImagesChange,
  onAddToChat,
  onAddToNotes,
}: {
  projectId: string;
  focusedDocumentId?: string | null;
  inputValue: string;
  onInputChange: (value: string) => void;
  attachedImages: File[];
  onAttachedImagesChange: (files: File[]) => void;
  onAddToChat: (text: string) => void;
  onAddToNotes: (text: string) => void;
}) {
  const [history, setHistory] = useState<ChatTurnRead[]>([]);
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ text: string; top: number; left: number } | null>(null);
  const [chatModel, setChatModel] = useState<ChatModel | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getChatHistory(projectId)
      .then(setHistory)
      .catch(() => {
        /* history is a nice-to-have on load; the panel still works without it */
      });
  }, [projectId]);

  // Which model answers, so a figure it can't read is pointed out before
  // it's sent (specs/013-bedrock-models, scenario 2.4).
  useEffect(() => {
    let cancelled = false;
    getProviderSettings()
      .then((settings) => {
        const chat = settings.tasks?.chat;
        if (cancelled || !chat) return;
        const provider = settings.catalog.chat.find((item) => item.id === chat.provider)?.label ?? chat.provider;
        setChatModel({ label: `${provider} · ${chat.model}`, acceptsImages: chat.accepts_images });
      })
      .catch(() => {
        /* without it there's no warning; the panel still works */
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  useEffect(() => {
    if (!menu) return;
    const pane = historyRef.current;
    function hide() {
      setMenu(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }
    pane?.addEventListener("scroll", hide, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      pane?.removeEventListener("scroll", hide);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  function dismissAnswerSelection() {
    window.getSelection()?.removeAllRanges();
    setMenu(null);
  }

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
    const files = attachedImages;
    if ((!question && files.length === 0) || submitting) return;

    const imageSrcs = files.map((file) => URL.createObjectURL(file));
    setSubmitting(true);
    setError(null);
    setPending({ question, imageSrcs });
    onInputChange("");
    onAttachedImagesChange([]);

    const images = await Promise.all(files.map(fileToBase64));

    await streamChat(
      projectId,
      { question, selected_text: null, focused_document_id: focusedDocumentId, images },
      {
        onComplete: (data) => {
          imageSrcs.forEach((url) => URL.revokeObjectURL(url));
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
              image_urls: files.map(
                (_, index) =>
                  `/api/projects/${projectId}/chat/${data.chat_turn_id}/image/${index}`,
              ),
            },
          ]);
          setPending(null);
          setSubmitting(false);
        },
        onError: (data) => {
          imageSrcs.forEach((url) => URL.revokeObjectURL(url));
          setError(data.message);
          setPending(null);
          setSubmitting(false);
          onInputChange(question);
          onAttachedImagesChange(files);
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

      <div ref={historyRef} className="flex-1 space-y-4 overflow-y-auto pr-1">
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
            onAnswerSelected={setMenu}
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
        {previewUrls.length > 0 && chatModel?.acceptsImages === false && (
          <p role="note" className="mb-2 flex items-start gap-1.5 px-1 text-xs leading-relaxed text-warning">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              Chat runs on {chatModel.label}, which can&rsquo;t read images, so the attached figure
              won&rsquo;t reach it.{" "}
              <Link href="/settings" className="font-medium underline underline-offset-2 hover:no-underline">
                Choose a Chat model that reads images
              </Link>
            </span>
          </p>
        )}
        {previewUrls.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {previewUrls.map((url, index) => (
              <div key={`${url}-${index}`} className="relative h-14 w-14 shrink-0">
                <img
                  src={url}
                  alt={`Attached excerpt ${index + 1}`}
                  className="h-14 w-14 rounded-md border border-border object-cover"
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
      {menu && (
        <SelectionMenu
          top={menu.top}
          left={menu.left}
          onAddToChat={() => {
            onAddToChat(menu.text);
            dismissAnswerSelection();
          }}
          onAddToNotes={() => {
            onAddToNotes(menu.text);
            dismissAnswerSelection();
          }}
        />
      )}
    </div>
  );
}

function ChatTurnView({
  question,
  answer,
  imageSrcs,
  thinking,
  onAnswerSelected,
}: {
  question: string;
  answer: string | null;
  imageSrcs: string[];
  thinking?: boolean;
  onAnswerSelected?: (menu: { text: string; top: number; left: number } | null) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="ml-auto flex w-fit max-w-[85%] flex-col gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm text-foreground">
        {imageSrcs.length === 1 && (
          <img
            src={imageSrcs[0]}
            alt="Attached excerpt 1"
            className="max-h-32 max-w-[13rem] rounded-md bg-card object-contain"
          />
        )}
        {imageSrcs.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {imageSrcs.map((src, index) => (
              <img
                key={`${src}-${index}`}
                src={src}
                alt={`Attached excerpt ${index + 1}`}
                className="h-16 w-16 rounded-md bg-card object-cover"
              />
            ))}
          </div>
        )}
        {question ? <p className="text-left leading-relaxed">{question}</p> : null}
      </div>
      {thinking ? (
        <div
          role="status"
          aria-live="polite"
          aria-label="Thinking"
          className="inline-flex items-center gap-1 rounded-md border border-ai/40 bg-card px-3 py-2.5"
        >
          <span className="thinking-dot" />
          <span className="thinking-dot" />
          <span className="thinking-dot" />
        </div>
      ) : (
        answer && (
          <div
            className="prose-chat max-w-[95%] rounded-md border border-ai/40 bg-card px-3 py-2"
            onMouseUp={() => {
              if (!onAnswerSelected) return;
              const selection = window.getSelection();
              const text = selection?.toString().trim();
              if (!text || !selection || selection.rangeCount === 0) {
                onAnswerSelected(null);
                return;
              }
              const position = menuPositionForRange(selection.getRangeAt(0));
              if (!position) {
                onAnswerSelected(null);
                return;
              }
              onAnswerSelected({ text, ...position });
            }}
          >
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
