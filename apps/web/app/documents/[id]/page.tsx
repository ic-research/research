"use client";

import { useEffect, useState } from "react";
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
import { DocumentDetail, getDocument, getDocumentFileUrl, IngestionStatus } from "@/lib/api";

// pdf.js touches browser-only globals (DOMMatrix, Canvas) at module-eval time,
// so it must never run during SSR — ssr:false keeps it out of the server bundle.
const PdfViewer = dynamic(
  () => import("@/components/viewer/PdfViewer").then((mod) => mod.PdfViewer),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Loading viewer...</p> },
);

const POLL_INTERVAL_MS = 2000;

export default function DocumentPage() {
  const params = useParams<{ id: string }>();
  const documentId = params.id;

  const [document, setDocument] = useState<DocumentDetail | null>(null);
  const [status, setStatus] = useState<IngestionStatus>("processing");
  const [error, setError] = useState<string | null>(null);
  // Lifted selection state: PdfViewer writes here, the chat input reads from it
  // (FR-004/FR-007 — a pure client-side handoff, no backend round-trip).
  const [chatInput, setChatInput] = useState("");
  const [chatImages, setChatImages] = useState<File[]>([]);
  const [companionTab, setCompanionTab] = useState<CompanionTab>("chat");
  const [companionOpen, setCompanionOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const result = await getDocument(documentId);
        if (cancelled) return;
        if (result.ready) {
          setDocument(result.document);
          setStatus("ready");
        } else {
          setStatus(result.status);
        }
        setError(null);
      } catch {
        if (!cancelled) setError("Could not load this document.");
      }
    }

    poll();
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [documentId]);

  function handleTextSelected(text: string) {
    setCompanionOpen(true);
    setCompanionTab("chat");
    setChatInput(text);
  }

  function handleRegionCaptured(file: File) {
    setCompanionOpen(true);
    setCompanionTab("chat");
    setChatImages((prev) => (prev.length >= 8 ? prev : [...prev, file]));
  }

  if (error) {
    return <p className="p-8 text-sm text-destructive">{error}</p>;
  }

  if (status !== "ready" || !document) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">
          {status === "failed"
            ? "This document failed to process and can't be opened."
            : "This document is still processing — check back in a moment."}
        </p>
      </main>
    );
  }

  return (
    <main
      className={`grid h-full min-h-0 gap-4 p-4 ${
        companionOpen
          ? "grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)]"
          : "grid-cols-1"
      }`}
    >
      <section className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card p-2">
        {document.normalized_content_url && (
          <PdfViewer
            fileUrl={getDocumentFileUrl(documentId)}
            onTextSelected={handleTextSelected}
            onRegionCaptured={handleRegionCaptured}
          />
        )}
        {!companionOpen && (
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
          chat={
            <ChatPanel
              documentId={documentId}
              inputValue={chatInput}
              onInputChange={setChatInput}
              attachedImages={chatImages}
              onAttachedImagesChange={setChatImages}
            />
          }
          notes={<NotesEditor documentId={documentId} />}
          article={<ArticleView documentId={documentId} />}
        />
      </div>
    </main>
  );
}
