"use client";

import dynamic from "next/dynamic";
import { useRef } from "react";
import type { Editor } from "@tiptap/react";
import { ArrowRightToLine, ClipboardCheck, RefreshCw, Wand2 } from "lucide-react";

import { EvaluationPanel } from "@/components/article/EvaluationPanel";
import { CitationStyleSelect } from "@/components/article/CitationStyleSelect";
import { ExportMenu } from "@/components/article/ExportMenu";
import { ReferencesPanel } from "@/components/article/ReferencesPanel";
import { useArticle } from "@/components/article/useArticle";
import { ProposalModal } from "@/components/notes/ProposalModal";
import { ActionButton } from "@/components/ui/ActionButton";
import { BusyOverlay } from "@/components/ui/BusyOverlay";
import { isBlankEditorContent } from "@/lib/articleHtml";
import { DocumentSummary, ExportFormat, exportArticle } from "@/lib/api";
import { useToast } from "@/components/toast/ToastProvider";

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
  documents = [],
  showEvaluation = false,
  onCitationClick,
}: {
  session: ArticleSession;
  documents?: DocumentSummary[];
  showEvaluation?: boolean;
  /** Navigate to a citation's source (T012) — only called for a document
   * still in the project; a citation pointing to one that's been removed
   * is reported here instead (T013), since `documents` is already in
   * scope at this level. */
  onCitationClick?: (payload: { documentId: string; page: number }) => void;
}) {
  const {
    article,
    title,
    content,
    loaded,
    busy,
    proposal,
    stylePending,
    changeCitationStyle,
    updateTitle,
    updateContent,
    generate,
    evaluate,
    extend,
    accept,
    discard,
  } = session;
  const editorRef = useRef<Editor | null>(null);
  const { showToast } = useToast();

  if (!loaded || !article) {
    return <p className="text-sm text-muted-foreground">Loading article...</p>;
  }

  const locked = busy !== null;
  const hasDraft = Boolean(title.trim() || !isBlankEditorContent(content));

  function documentTitle(documentId: string): string {
    return documents.find((doc) => doc.id === documentId)?.title ?? "Unknown source";
  }

  function handleCitationClick(payload: { documentId: string; page: number }) {
    if (!documents.some((doc) => doc.id === payload.documentId)) {
      showToast("This citation's source is no longer in this project.", "error");
      return;
    }
    onCitationClick?.(payload);
  }

  async function handleExport(format: ExportFormat | "pdf") {
    if (format === "pdf") {
      window.print();
      return;
    }
    try {
      await exportArticle(article!.id, format);
    } catch {
      showToast("Export failed.", "error");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">Article</h2>
        <div className="flex flex-wrap items-center gap-1.5">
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
          <ExportMenu disabled={!hasDraft} onExport={(format) => void handleExport(format)} />
          <CitationStyleSelect
            value={article.citation_style ?? "numbered"}
            onChange={(style) => void changeCitationStyle(style)}
            disabled={locked}
            pending={stylePending}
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
        onCitationClick={handleCitationClick}
        citableDocuments={documents}
        citationStyle={article.citation_style}
        citationNames={article.citation_display?.names}
      />

      {(article.references ?? []).length > 0 && (
        <div className="mt-3">
          <ReferencesPanel references={article.references} documentTitle={documentTitle} />
        </div>
      )}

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
