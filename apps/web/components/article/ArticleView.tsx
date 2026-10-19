"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { ArrowRightToLine, ClipboardCheck, RefreshCw, Wand2 } from "lucide-react";

import { ArticleMenu } from "@/components/article/ArticleMenu";
import { EvaluationPanel } from "@/components/article/EvaluationPanel";
import { ReferencesPanel } from "@/components/article/ReferencesPanel";
import { useArticle } from "@/components/article/useArticle";
import { DocumentDetailsDialog } from "@/components/library/DocumentDetailsDialog";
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

/**
 * The article's actions for the studio header (Write layout): the one
 * primary action, Generate or Regenerate, and the ⋯ menu with the citation
 * style and exports. Extend lives on the selection menu, where it acts;
 * Evaluate lives in the Review tab, beside its report.
 */
export function ArticleActions({ session }: { session: ArticleSession }) {
  const { article, title, content, loaded, busy, stylePending, changeCitationStyle, generate } = session;
  const { showToast } = useToast();
  if (!loaded || !article) return null;

  const locked = busy !== null;
  const hasDraft = Boolean(title.trim() || !isBlankEditorContent(content));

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
    <div className="flex items-center gap-1.5 print:hidden">
      <ActionButton
        icon={hasDraft ? RefreshCw : Wand2}
        label={busy === "generate" ? "Drafting…" : hasDraft ? "Regenerate" : "Generate article"}
        tone="primary"
        onClick={() => void generate()}
        disabled={locked}
      />
      <ArticleMenu
        citationStyle={article.citation_style ?? "numbered"}
        onCitationStyle={(style) => void changeCitationStyle(style)}
        styleDisabled={locked}
        stylePending={stylePending}
        canExport={hasDraft}
        onExport={(format) => void handleExport(format)}
      />
    </div>
  );
}

export function ArticleCanvas({
  session,
  documents = [],
  showEvaluation = false,
  onCitationClick,
  onDocumentUpdated,
}: {
  session: ArticleSession;
  documents?: DocumentSummary[];
  /** A paper's details were edited from the References panel. */
  onDocumentUpdated?: (updated: DocumentSummary) => void;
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
    refresh,
    updateTitle,
    updateContent,
    extend,
    accept,
    discard,
  } = session;
  const { showToast } = useToast();
  // The paper whose details are being edited from the References panel.
  const [detailsFor, setDetailsFor] = useState<string | null>(null);

  if (!loaded || !article) {
    return <p className="text-sm text-muted-foreground">Loading article...</p>;
  }

  const locked = busy !== null;

  function handleCitationClick(payload: { documentId: string; page: number }) {
    if (!documents.some((doc) => doc.id === payload.documentId)) {
      showToast("This citation's source is no longer in this project.", "error");
      return;
    }
    onCitationClick?.(payload);
  }

  return (
    <div className="print-flow flex min-h-0 flex-1 flex-col">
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

      <RichEditor
        content={content}
        editable={!locked}
        onChange={updateContent}
        onCitationClick={handleCitationClick}
        citableDocuments={documents}
        citationStyle={article.citation_style}
        citationNames={article.citation_display?.names}
        citationOrder={article.citation_display?.entries.map((entry) => entry.document_id)}
        onExtend={(passage) => void extend(passage)}
        extendDisabled={locked}
        header={
          <>
            {/* Wraps instead of cutting a long title off; Enter moves on to
                the body. */}
            <textarea
              aria-label="article-title"
              value={title}
              rows={1}
              onChange={(event) => updateTitle(event.target.value.replace(/\s*\n\s*/g, " "))}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              placeholder="Untitled article"
              className="article-title-field mb-6 block w-full resize-none overflow-hidden border-0 bg-transparent text-[1.625rem] font-semibold leading-tight tracking-[-0.015em] text-foreground outline-none [field-sizing:content] [text-wrap:balance] placeholder:text-muted-foreground/70 print:hidden"
            />
            {/* An input can't wrap, so a long title printed cut off: print it as text. */}
            {title.trim() && <h1 className="article-print-title hidden print:block">{title}</h1>}
          </>
        }
        footer={
          (article.citation_display?.entries ?? []).length > 0 ? (
            <ReferencesPanel
              entries={article.citation_display.entries}
              style={article.citation_style}
              onEditDetails={(documentId) => setDetailsFor(documentId)}
            />
          ) : null
        }
      />

      {detailsFor && documents.some((doc) => doc.id === detailsFor) && (
        <DocumentDetailsDialog
          paper={documents.find((doc) => doc.id === detailsFor)!}
          onClose={() => setDetailsFor(null)}
          onSaved={(updated) => {
            setDetailsFor(null);
            onDocumentUpdated?.(updated);
            // Names and entries are formatted by the API: fetch them again.
            void refresh();
          }}
        />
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
