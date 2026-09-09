"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import dynamic from "next/dynamic";

import { ArticleView } from "@/components/article/ArticleView";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { NotesEditor } from "@/components/notes/NotesEditor";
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
    <main className="grid h-full grid-cols-3 gap-4 p-4">
      <section className="overflow-y-auto rounded-2xl border border-border bg-card p-4">
        {document.normalized_content_url && (
          <PdfViewer
            fileUrl={getDocumentFileUrl(documentId)}
            onTextSelected={setChatInput}
          />
        )}
      </section>
      <section className="flex flex-col rounded-2xl border border-border bg-card p-4">
        <ChatPanel documentId={documentId} inputValue={chatInput} onInputChange={setChatInput} />
      </section>
      <section className="flex flex-col gap-4 overflow-y-auto">
        <div className="flex h-1/2 flex-col rounded-2xl border border-border bg-card p-4">
          <NotesEditor documentId={documentId} />
        </div>
        <div className="flex h-1/2 flex-col rounded-2xl border border-border bg-card p-4">
          <ArticleView documentId={documentId} />
        </div>
      </section>
    </main>
  );
}
