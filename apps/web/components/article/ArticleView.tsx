"use client";

import dynamic from "next/dynamic";
import { useRef } from "react";
import type { Editor } from "@tiptap/react";
import { ClipboardCheck, RefreshCw, Sparkles } from "lucide-react";

import { EvaluationPanel } from "@/components/article/EvaluationPanel";
import { useArticle } from "@/components/article/useArticle";
import { ProposalBanner } from "@/components/notes/ProposalBanner";
import { isBlankEditorContent } from "@/lib/articleHtml";

const RichEditor = dynamic(
  () => import("@/components/article/RichEditor").then((mod) => mod.RichEditor),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Loading editor…</p> },
);

export type ArticleSession = ReturnType<typeof useArticle>;

function selectedPlainText(editor: Editor): string {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, "\n");
}

function ThinkingPanel({
  kicker,
  body,
  label,
}: {
  kicker: string;
  body: string;
  label: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="rounded-md border border-ai/40 bg-ai-muted px-4 py-3"
    >
      <p className="text-xs font-medium uppercase tracking-wider text-ai">{kicker}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{body}</p>
      <div className="mt-3 inline-flex items-center gap-1">
        <span className="thinking-dot" />
        <span className="thinking-dot" />
        <span className="thinking-dot" />
      </div>
    </div>
  );
}

export function ArticleCanvas({
  session,
  showEvaluation = false,
}: {
  session: ArticleSession;
  showEvaluation?: boolean;
}) {
  const {
    article,
    title,
    content,
    loaded,
    busy,
    saveError,
    error,
    proposal,
    updateTitle,
    updateContent,
    generate,
    evaluate,
    extend,
    accept,
    discard,
  } = session;
  const editorRef = useRef<Editor | null>(null);

  if (!loaded || !article) {
    return <p className="text-sm text-muted-foreground">Loading article...</p>;
  }

  const locked = busy !== null;
  const hasDraft = Boolean(title.trim() || !isBlankEditorContent(content));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">Article</h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void generate()}
            disabled={locked}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            {hasDraft ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
            {busy === "generate" ? "Drafting…" : hasDraft ? "Regenerate" : "Generate article"}
          </button>
          <button
            type="button"
            onClick={() => {
              const editor = editorRef.current;
              void extend(editor ? selectedPlainText(editor) : "");
            }}
            disabled={locked}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {busy === "extend" ? "Extending…" : "Extend"}
          </button>
          <button
            type="button"
            onClick={() => void evaluate()}
            disabled={locked || !hasDraft}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/25 disabled:opacity-50"
          >
            <ClipboardCheck className="h-3.5 w-3.5 text-primary" />
            {busy === "evaluate" ? "Evaluating…" : "Evaluate"}
          </button>
        </div>
      </div>

      {error && <p className="mb-3 shrink-0 text-xs text-destructive">{error}</p>}
      {saveError && (
        <p className="mb-3 shrink-0 text-xs text-destructive">Not saved — will retry on your next edit.</p>
      )}

      {busy === "generate" && (
        <div className="mb-3">
          <ThinkingPanel
            kicker="Drafting"
            body="Writing from your project notes. Your current text stays until this finishes."
            label="Generating article"
          />
        </div>
      )}
      {busy === "evaluate" && (
        <div className="mb-3">
          <ThinkingPanel
            kicker="Evaluating"
            body="Checking coverage and unsupported claims against your notes."
            label="Evaluating article"
          />
        </div>
      )}
      {busy === "extend" && (
        <div className="mb-3">
          <ThinkingPanel
            kicker="Extending"
            body="Drafting a continuation of the selected passage."
            label="Extending article"
          />
        </div>
      )}

      <input
        aria-label="article-title"
        value={title}
        onChange={(event) => updateTitle(event.target.value)}
        placeholder="Title"
        className="mb-3 w-full border-0 bg-transparent text-base font-semibold text-foreground outline-none placeholder:text-muted-foreground"
      />
      <RichEditor
        content={content}
        editable={!locked}
        onChange={updateContent}
        onReady={(next) => {
          editorRef.current = next;
        }}
      />

      {proposal && busy !== "extend" && (
        <div className="mt-3">
          <ProposalBanner suggestion={proposal.suggestion} onAccept={accept} onDiscard={discard} busy={locked} />
        </div>
      )}

      {showEvaluation && article.evaluation && (
        <div className="mt-3">
          <EvaluationPanel evaluation={article.evaluation} />
        </div>
      )}
    </div>
  );
}
