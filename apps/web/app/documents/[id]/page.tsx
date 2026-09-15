"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { PanelRightOpen } from "lucide-react";

import { ArticleView } from "@/components/article/ArticleView";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { NotesEditor } from "@/components/notes/NotesEditor";
import {
  CompanionPanel,
  CompanionTab,
} from "@/components/workspace/CompanionPanel";
import { DocumentDetail, getDocument, getDocumentFileUrl, getDocumentStatus } from "@/lib/api";

const PdfViewer = dynamic(
  () => import("@/components/viewer/PdfViewer").then((mod) => mod.PdfViewer),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Loading viewer...</p> },
);

const POLL_INTERVAL_MS = 2000;

export default function DocumentPage() {
  const params = useParams<{ id: string }>();
  const documentId = params.id;

  const [document, setDocument] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatImages, setChatImages] = useState<File[]>([]);
  const [companionTab, setCompanionTab] = useState<CompanionTab>("chat");
  const [companionOpen, setCompanionOpen] = useState(true);
  const [noteQuote, setNoteQuote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | undefined;

    async function loadDetail() {
      try {
        const next = await getDocument(documentId);
        if (cancelled) return;
        setDocument(next);
        setError(null);
        if (next.ingestion_status !== "processing" && interval) {
          clearInterval(interval);
          interval = undefined;
        }
      } catch {
        if (!cancelled) setError("Could not load this document.");
      }
    }

    async function pollStatus() {
      try {
        const status = await getDocumentStatus(documentId);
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
  }, [documentId]);

  const ready = document?.ingestion_status === "ready";

  function handleTextSelected(text: string) {
    if (!ready) return;
    setCompanionOpen(true);
    setCompanionTab("chat");
    setChatInput(text);
  }

  function handleAddToNotes(text: string) {
    if (!ready) return;
    setCompanionOpen(true);
    setCompanionTab("notes");
    setNoteQuote(text);
  }

  const clearNoteQuote = useCallback(() => setNoteQuote(null), []);

  function handleRegionCaptured(file: File) {
    if (!ready) return;
    setCompanionOpen(true);
    setCompanionTab("chat");
    setChatImages((prev) => (prev.length >= 8 ? prev : [...prev, file]));
  }

  if (error) {
    return <p className="p-8 text-sm text-destructive">{error}</p>;
  }

  if (!document) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">Opening paper…</p>
      </main>
    );
  }

  const lock =
    document.ingestion_status === "processing"
      ? {
          kicker: "Indexing",
          title: "Preparing this paper",
          body: "You can read it now. Chat, notes, and write unlock when the search index is ready.",
        }
      : document.ingestion_status === "failed"
        ? {
            kicker: "Indexing",
            title: "Couldn't index this paper",
            body:
              document.ingestion_error ||
              "You can still read it. Chat, notes, and write stay unavailable.",
          }
        : null;

  return (
    <main
      className={`grid h-full min-h-0 gap-4 p-4 ${
        companionOpen
          ? "grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)]"
          : "grid-cols-1"
      }`}
    >
      <section className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card p-2">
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
        {document.normalized_content_url && (
          <PdfViewer
            fileUrl={getDocumentFileUrl(documentId)}
            fileName={document.title}
            askEnabled={ready}
            onTextSelected={handleTextSelected}
            onAddToNotes={handleAddToNotes}
            onRegionCaptured={handleRegionCaptured}
          />
        )}
        {!companionOpen && !lock && (
          <button
            type="button"
            onClick={() => setCompanionOpen(true)}
            aria-label="Show companion"
            className="absolute right-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <PanelRightOpen className="h-4 w-4" />
          </button>
        )}
      </section>
      <div className={companionOpen ? "flex h-full min-h-0 min-w-0 flex-col" : "hidden"}>
        <CompanionPanel
          tab={companionTab}
          onTabChange={setCompanionTab}
          onCollapse={() => setCompanionOpen(false)}
          lock={lock}
          chat={
            ready ? (
              <ChatPanel
                documentId={documentId}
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
            ready ? (
              <NotesEditor
                documentId={documentId}
                quoteToAppend={noteQuote}
                onQuoteConsumed={clearNoteQuote}
              />
            ) : null
          }
          article={ready ? <ArticleView documentId={documentId} /> : null}
        />
      </div>
    </main>
  );
}
