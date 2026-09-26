"use client";

import dynamic from "next/dynamic";
import { useRef } from "react";
import type { Editor } from "@tiptap/react";
import { ArrowRightToLine, ClipboardCheck, RefreshCw, Wand2 } from "lucide-react";

import { EvaluationPanel } from "@/components/article/EvaluationPanel";
import { useArticle } from "@/components/article/useArticle";
import { ProposalModal } from "@/components/notes/ProposalModal";
import { ActionButton } from "@/components/ui/ActionButton";
import { BusyOverlay } from "@/components/ui/BusyOverlay";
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
          <ActionButton
            icon={hasDraft ? RefreshCw : Wand2}
            label={busy === "generate" ? "Drafting…" : hasDraft ? "Regenerate" : "Generate article"}
            tone="primary"
            onClick={() => void generate()}
            disabled={locked}
          />
          <ActionButton
            icon={ArrowRightToLine}
            label={busy === "extend" ? "Extending…" : "Extend"}
            tone="ai"
            onClick={() => {
              const editor = editorRef.current;
              void extend(editor ? selectedPlainText(editor) : "");
            }}
            disabled={locked}
          />
          <ActionButton
            icon={ClipboardCheck}
            label={busy === "evaluate" ? "Evaluating…" : "Evaluate"}
            tone="primary"
            onClick={() => void evaluate()}
            disabled={locked || !hasDraft}
          />
        </div>
      </div>

      {busy === "generate" && (
        <BusyOverlay
          kicker="Drafting"
          body="Writing from your project notes. Your current text stays until this finishes."
          label="Generating article"
          icon={Wand2}
        />
      )}
      {busy === "evaluate" && (
        <BusyOverlay
          kicker="Evaluating"
          body="Checking coverage and unsupported claims against your notes."
          label="Evaluating article"
          icon={ClipboardCheck}
        />
      )}
      {busy === "extend" && (
        <BusyOverlay
          kicker="Extending"
          body="Drafting a continuation of the selected passage."
          label="Extending article"
          icon={ArrowRightToLine}
        />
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
        <ProposalModal
          selectedPassage={proposal.selected_passage}
          suggestion={proposal.suggestion}
          onAccept={accept}
          onDiscard={discard}
          busy={locked}
        />
      )}

      {showEvaluation && article.evaluation && (
        <div className="mt-3">
          <EvaluationPanel evaluation={article.evaluation} />
        </div>
      )}
    </div>
  );
}
