"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, BookOpen, ClipboardCheck } from "lucide-react";

import { ArticleActions, ArticleCanvas } from "@/components/article/ArticleView";
import { EvaluationPanel } from "@/components/article/EvaluationPanel";
import { useArticle } from "@/components/article/useArticle";
import { NotesEditor } from "@/components/notes/NotesEditor";
import { useToast } from "@/components/toast/ToastProvider";
import { ActionButton } from "@/components/ui/ActionButton";
import {
  DocumentDetail,
  ProjectDetail,
  getDocument,
  getDocumentFileUrl,
  getProject,
} from "@/lib/api";
import { isBlankEditorContent } from "@/lib/articleHtml";

const PdfViewer = dynamic(
  () => import("@/components/viewer/PdfViewer").then((mod) => mod.PdfViewer),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Loading viewer...</p> },
);

type RailTab = "notes" | "review";

export function WriteStudio({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [peekDocument, setPeekDocument] = useState<DocumentDetail | null>(null);
  const [peekPage, setPeekPage] = useState<number | undefined>(undefined);
  const [peekJump, setPeekJump] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [paperPeek, setPaperPeek] = useState(false);
  const [rail, setRail] = useState<RailTab>("notes");
  const session = useArticle(projectId, () => setRail("review"));
  const { showToast } = useToast();

  useEffect(() => {
    getProject(projectId)
      .then((next) => {
        setProject(next);
        setError(null);
      })
      .catch(() => setError("Could not load this project."));
  }, [projectId]);

  useEffect(() => {
    const first = project?.documents[0];
    if (!first) {
      setPeekDocument(null);
      return;
    }
    getDocument(first.id)
      .then(setPeekDocument)
      .catch(() => setPeekDocument(null));
  }, [project]);

  const ignoreCapture = useCallback(() => undefined, []);

  // ArticleCanvas already checked the citation's document is still in the
  // project (T013) before calling this — just open/switch Paper peek and
  // jump to the page (T012).
  function handleCitationClick({ documentId, page }: { documentId: string; page: number }) {
    setPaperPeek(true);
    setPeekPage(page);
    setPeekJump((n) => n + 1);
    if (peekDocument?.id === documentId) return;
    getDocument(documentId)
      .then(setPeekDocument)
      .catch(() => showToast("Could not open the source paper.", "error"));
  }

  if (error) {
    return <p className="p-8 text-sm text-destructive">{error}</p>;
  }

  if (!project) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">Opening studio…</p>
      </main>
    );
  }

  const paperHref = `/projects/${projectId}`;

  return (
    <main className="print-flow write-studio flex h-full min-h-0 flex-col gap-4 p-4">
      {/* Where you are on the left; the article's actions on the right:
          the view toggle, the one primary action, and the ⋯ menu. */}
      <header className="flex shrink-0 items-center gap-3">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1 text-sm">
          <Link
            href={paperHref}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Research
          </Link>
          <span aria-hidden className="text-muted-foreground/60">/</span>
          <h1 className="min-w-0 truncate px-1 font-medium text-foreground">{project.title}</h1>
        </nav>
        {peekDocument?.normalized_content_url && (
          <button
            type="button"
            aria-pressed={paperPeek}
            onClick={() => setPaperPeek((open) => !open)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors ${
              paperPeek
                ? "bg-primary/15 text-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Paper peek
          </button>
        )}
        <span aria-hidden className="h-5 w-px bg-border" />
        <ArticleActions session={session} />
      </header>

      {/* Columns follow the studio's own width (globals.css, .write-grid):
          the rail drops below the article rather than squeezing it. */}
      <div className="print-flow write-grid min-h-0 flex-1" data-peek={paperPeek && Boolean(peekDocument?.normalized_content_url)}>
        {paperPeek && peekDocument?.normalized_content_url && (
          <section
            aria-label="Paper peek"
            className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card p-2 print:hidden"
          >
            {/* Which paper is open: citations can switch it, so it isn't always the first one. */}
            <header className="mb-1.5 flex min-w-0 shrink-0 items-center gap-1.5 px-1 pt-0.5">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <h2 className="min-w-0 truncate text-xs font-medium text-foreground" title={peekDocument.title}>
                {peekDocument.title}
              </h2>
            </header>
            <PdfViewer
              documentId={peekDocument.id}
              fileUrl={getDocumentFileUrl(peekDocument.id)}
              fileName={peekDocument.title}
              initialPage={peekPage}
              jumpRequest={peekJump}
              askEnabled={false}
              onTextSelected={ignoreCapture}
              onAddToNotes={ignoreCapture}
              onRegionCaptured={ignoreCapture}
            />
          </section>
        )}

        <section
          aria-label="Article"
          className="print-flow flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card"
        >
          <ArticleCanvas
            session={session}
            documents={project.documents}
            onCitationClick={handleCitationClick}
            onDocumentUpdated={(updated) =>
              setProject((current) =>
                current && {
                  ...current,
                  documents: current.documents.map((doc) => (doc.id === updated.id ? { ...doc, ...updated } : doc)),
                },
              )
            }
          />
        </section>

        <aside className="write-rail flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
          <div role="tablist" aria-label="Source" className="flex shrink-0 gap-1 border-b border-border px-2">
            <RailTabButton id="notes" label="Notes" selected={rail === "notes"} onSelect={setRail} />
            <RailTabButton id="review" label="Review" selected={rail === "review"} onSelect={setRail} />
          </div>
          <div
            role="tabpanel"
            id="studio-panel-notes"
            aria-labelledby="studio-tab-notes"
            hidden={rail !== "notes"}
            className={rail === "notes" ? "flex min-h-0 flex-1 flex-col overflow-hidden p-4" : undefined}
          >
            <NotesEditor projectId={projectId} />
          </div>
          <div
            role="tabpanel"
            id="studio-panel-review"
            aria-labelledby="studio-tab-review"
            hidden={rail !== "review"}
            className={rail === "review" ? "flex min-h-0 flex-1 flex-col overflow-y-auto p-4" : undefined}
          >
            <ReviewPane session={session} onEvaluate={() => void session.evaluate()} />
          </div>
        </aside>
      </div>
    </main>
  );
}

function RailTabButton({
  id,
  label,
  selected,
  onSelect,
}: {
  id: RailTab;
  label: string;
  selected: boolean;
  onSelect: (id: RailTab) => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={`studio-tab-${id}`}
      aria-selected={selected}
      aria-controls={`studio-panel-${id}`}
      onClick={() => onSelect(id)}
      className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
        selected
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
    </button>
  );
}

function ReviewPane({
  session,
  onEvaluate,
}: {
  session: ReturnType<typeof useArticle>;
  onEvaluate: () => void;
}) {
  const { article, loaded, busy, content, title } = session;
  if (!loaded) {
    return <p className="text-sm text-muted-foreground">Loading review…</p>;
  }
  if (!article || !(title.trim() || !isBlankEditorContent(content))) {
    return <p className="text-sm text-muted-foreground">Write or draft an article first, then evaluate it here.</p>;
  }
  if (!article.evaluation) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-2 text-center">
        <ClipboardCheck className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          Evaluate the draft to see coverage gaps and unsupported claims.
        </p>
        <ActionButton
          icon={ClipboardCheck}
          label={busy === "evaluate" ? "Evaluating…" : "Evaluate"}
          tone="primary"
          onClick={onEvaluate}
          disabled={busy !== null}
        />
      </div>
    );
  }
  // Re-running is always at hand: the report says when it's out of date.
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Checked against your notes</p>
        <ActionButton
          icon={ClipboardCheck}
          label={busy === "evaluate" ? "Evaluating…" : "Evaluate"}
          tone="primary"
          onClick={onEvaluate}
          disabled={busy !== null}
        />
      </div>
      <EvaluationPanel evaluation={article.evaluation} />
    </div>
  );
}
