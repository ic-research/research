"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { PanelRightOpen, Plus, TextQuote, X } from "lucide-react";

import { ChatPanel } from "@/components/chat/ChatPanel";
import { DocumentMenu } from "@/components/library/DocumentMenu";
import { UploadDialog } from "@/components/library/UploadDialog";
import { NotesEditor } from "@/components/notes/NotesEditor";
import { useToast } from "@/components/toast/ToastProvider";
import {
  CompanionPanel,
  CompanionTab,
  WriteLink,
} from "@/components/workspace/CompanionPanel";
import {
  DocumentDetail,
  DocumentSummary,
  ProjectDetail,
  getDocument,
  getDocumentFileUrl,
  getDocumentStatus,
  getProject,
  quoteIntoNotes,
} from "@/lib/api";

const PdfViewer = dynamic(
  () => import("@/components/viewer/PdfViewer").then((mod) => mod.PdfViewer),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Loading viewer...</p> },
);

const POLL_INTERVAL_MS = 2000;

export function ResearchWorkspace({ projectId }: { projectId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPaper = searchParams.get("paper");
  // Deep links from search (specs/010-cross-project-search, FR-008):
  // ?tab=notes opens the Notes tab; ?page=N opens the paper at page N;
  // ?section=… names where a passage is when its page wasn't found.
  const requestedTab = searchParams.get("tab");
  const requestedPage = Number.parseInt(searchParams.get("page") ?? "", 10);
  const initialPage = Number.isFinite(requestedPage) && requestedPage >= 1 ? requestedPage : undefined;
  const requestedSection = searchParams.get("section");

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [document, setDocument] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatImages, setChatImages] = useState<File[]>([]);
  const [companionTab, setCompanionTab] = useState<CompanionTab>("chat");
  const [companionOpen, setCompanionOpen] = useState(true);
  const [noteQuote, setNoteQuote] = useState<string | null>(null);
  const [noteSyncContent, setNoteSyncContent] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [dismissedSection, setDismissedSection] = useState<string | null>(null);
  const { showToast } = useToast();

  // Applied when ?tab= changes, including within this project (a link to the
  // same page with a new query doesn't remount the workspace). Adjusting
  // state during render, per React's "storing information from previous
  // renders" pattern, rather than in an effect.
  const [appliedTab, setAppliedTab] = useState<string | null>(null);
  if (requestedTab !== appliedTab) {
    setAppliedTab(requestedTab);
    if (requestedTab === "notes") {
      setCompanionOpen(true);
      setCompanionTab("notes");
    }
  }

  const paperId = useMemo(() => {
    if (!project) return requestedPaper;
    if (requestedPaper && project.documents.some((item) => item.id === requestedPaper)) {
      return requestedPaper;
    }
    return project.documents[0]?.id ?? null;
  }, [project, requestedPaper]);

  const refreshProject = useCallback(() => {
    getProject(projectId)
      .then((next) => {
        setProject(next);
        setError(null);
      })
      .catch(() => setError("Could not load this project."));
  }, [projectId]);

  useEffect(() => {
    refreshProject();
  }, [refreshProject]);

  useEffect(() => {
    if (!paperId) {
      setDocument(null);
      return;
    }
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | undefined;

    async function loadDetail() {
      try {
        const next = await getDocument(paperId!);
        if (cancelled) return;
        setDocument(next);
        if (next.ingestion_status !== "processing" && interval) {
          clearInterval(interval);
          interval = undefined;
        }
      } catch {
        if (!cancelled) setError("Could not load this paper.");
      }
    }

    async function pollStatus() {
      try {
        const status = await getDocumentStatus(paperId!);
        if (cancelled) return;
        if (status.ingestion_status === "processing") {
          setDocument((prev) =>
            prev
              ? {
                  ...prev,
                  ingestion_status: status.ingestion_status,
                  ingestion_error: status.ingestion_error,
                }
              : prev,
          );
          return;
        }
        if (interval) {
          clearInterval(interval);
          interval = undefined;
        }
        await loadDetail();
        refreshProject();
      } catch {
        /* next tick retries */
      }
    }

    interval = setInterval(pollStatus, POLL_INTERVAL_MS);
    loadDetail();
    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
    };
  }, [paperId, refreshProject]);

  const anyReady = (project?.documents ?? []).some((item) => item.ingestion_status === "ready");
  const paperReady = document?.ingestion_status === "ready";

  function selectPaper(id: string) {
    router.replace(`/projects/${projectId}?paper=${id}`);
  }

  function handleTextSelected(text: string) {
    if (!anyReady) return;
    setCompanionOpen(true);
    setCompanionTab("chat");
    setChatInput(text);
  }

  function handleAddToNotes(text: string) {
    setCompanionOpen(true);
    setCompanionTab("notes");
    setNoteQuote(text);
  }

  const clearNoteQuote = useCallback(() => setNoteQuote(null), []);

  // A PDF selection has a real source (this document, this page) to record,
  // unlike a chat-answer selection above — routed through quoteIntoNotes()
  // instead of the plain client-side append handleAddToNotes() does.
  async function handlePdfAddToNotes(text: string, page: number) {
    setCompanionOpen(true);
    setCompanionTab("notes");
    if (!document) return;
    try {
      const note = await quoteIntoNotes(projectId, {
        quoted_text: text,
        document_id: document.id,
        page,
      });
      setNoteSyncContent(note.content);
    } catch {
      showToast("Could not add this passage to your notes.", "error");
    }
  }

  const clearNoteSyncContent = useCallback(() => setNoteSyncContent(null), []);

  function handleRegionCaptured(file: File) {
    if (!anyReady) return;
    setCompanionOpen(true);
    setCompanionTab("chat");
    setChatImages((prev) => (prev.length >= 8 ? prev : [...prev, file]));
  }

  if (error && !project) {
    return <p className="p-8 text-sm text-destructive">{error}</p>;
  }

  if (!project) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">Opening project…</p>
      </main>
    );
  }

  const lock =
    document == null
      ? {
          kicker: "Papers",
          title: "Add a paper to this project",
          body: "Notes and Write are ready. Chat unlocks once a paper is indexed.",
        }
      : document.ingestion_status === "processing"
        ? {
            kicker: "Indexing",
            title: "Preparing this paper",
            body: "You can read it now. Chat unlocks when at least one paper is indexed.",
          }
        : document.ingestion_status === "failed"
          ? {
              kicker: "Indexing",
              title: "Couldn't index this paper",
              body: document.ingestion_error || "You can still read it. Chat stays unavailable until another paper is ready.",
            }
          : !anyReady
            ? {
                kicker: "Indexing",
                title: "No indexed papers yet",
                body: "Chat unlocks when a paper is ready. Notes are available now.",
              }
            : null;

  const chatLocked = !anyReady;

  return (
    <main
      className={`grid h-full min-h-0 gap-4 p-4 ${
        companionOpen ? "grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)]" : "grid-cols-1"
      }`}
    >
      <section className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card p-2">
        <div className="mb-2 flex shrink-0 items-center gap-2 px-1">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{project.title}</h1>
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
            Add paper
          </button>
        </div>
        {project.documents.length > 0 && (
          <ul className="mb-2 flex shrink-0 gap-1 overflow-x-auto px-1">
            {project.documents.map((paper) => (
              <PaperPill
                key={paper.id}
                paper={paper}
                selected={paper.id === paperId}
                onSelect={() => selectPaper(paper.id)}
                onChanged={refreshProject}
              />
            ))}
          </ul>
        )}
        {lock && !companionOpen && (
          <div className="mb-2 flex shrink-0 items-start gap-2">
            <p className="min-w-0 flex-1 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs leading-relaxed text-muted-foreground">
              {lock.title}. {lock.body}
            </p>
            <button
              type="button"
              onClick={() => setCompanionOpen(true)}
              aria-label="Show companion"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          </div>
        )}
        {document && requestedSection && !initialPage && document.id === requestedPaper &&
          dismissedSection !== requestedSection && (
            <div
              role="status"
              className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
            >
              <TextQuote className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                This passage is in <span className="font-medium text-foreground">{requestedSection}</span>.
              </span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setDismissedSection(requestedSection)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-accent hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        {document?.normalized_content_url && (
          <PdfViewer
            documentId={document.id}
            initialPage={document.id === requestedPaper ? initialPage : undefined}
            fileUrl={getDocumentFileUrl(document.id)}
            fileName={document.title}
            askEnabled={paperReady}
            onTextSelected={handleTextSelected}
            onAddToNotes={handlePdfAddToNotes}
            onRegionCaptured={handleRegionCaptured}
          />
        )}
        {!document && (
          <div className="flex flex-1 items-center justify-center p-8">
            <p className="text-sm text-muted-foreground">Add a paper to start reading.</p>
          </div>
        )}
        {!companionOpen && !lock && (
          <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-md border border-border bg-card p-0.5">
            <WriteLink href={`/projects/${projectId}/write`} />
            <button
              type="button"
              onClick={() => setCompanionOpen(true)}
              aria-label="Show companion"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          </div>
        )}
      </section>
      <div className={companionOpen ? "flex h-full min-h-0 min-w-0 flex-col" : "hidden"}>
        <CompanionPanel
          tab={companionTab}
          onTabChange={setCompanionTab}
          onCollapse={() => setCompanionOpen(false)}
          writeHref={`/projects/${projectId}/write`}
          writeDisabled={false}
          chatDisabled={chatLocked}
          lock={chatLocked && companionTab === "chat" ? lock : null}
          chat={
            anyReady ? (
              <ChatPanel
                projectId={projectId}
                focusedDocumentId={document?.id}
                inputValue={chatInput}
                onInputChange={setChatInput}
                attachedImages={chatImages}
                onAttachedImagesChange={setChatImages}
                onAddToChat={handleTextSelected}
                onAddToNotes={handleAddToNotes}
              />
            ) : null
          }
          notes={
            <NotesEditor
              projectId={projectId}
              quoteToAppend={noteQuote}
              onQuoteConsumed={clearNoteQuote}
              externalContent={noteSyncContent}
              onExternalContentConsumed={clearNoteSyncContent}
            />
          }
        />
      </div>
      {uploadOpen && (
        <UploadDialog
          projectId={projectId}
          onClose={() => setUploadOpen(false)}
          onUploaded={(result) => {
            refreshProject();
            selectPaper(result.document.id);
          }}
        />
      )}
    </main>
  );
}

function PaperPill({
  paper,
  selected,
  onSelect,
  onChanged,
}: {
  paper: DocumentSummary;
  selected: boolean;
  onSelect: () => void;
  onChanged: () => void;
}) {
  return (
    <li className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={onSelect}
        className={`max-w-[14rem] truncate rounded-md px-2.5 py-1 text-xs font-medium ${
          selected ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        {paper.title}
      </button>
      <DocumentMenu documentId={paper.id} title={paper.title} onRenamed={onChanged} onDeleted={onChanged} />
    </li>
  );
}
