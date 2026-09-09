"use client";

import { FileText, PenLine, BookOpen, ScrollText } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DocumentMenu } from "@/components/library/DocumentMenu";
import { UploadButton } from "@/components/library/UploadButton";
import { DeskDocument, DeskRead, IngestionStatus, getDesk } from "@/lib/api";

const POLL_INTERVAL_MS = 2000;

type DeskFilter = "papers" | "ready" | "notes" | "articles";

function sortForContinue(documents: DeskDocument[]): DeskDocument[] {
  return [...documents].sort((a, b) => {
    const aOpened = a.last_opened_at ? Date.parse(a.last_opened_at) : 0;
    const bOpened = b.last_opened_at ? Date.parse(b.last_opened_at) : 0;
    if (aOpened !== bOpened) return bOpened - aOpened;
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

function attentionReason(doc: DeskDocument): string | null {
  if (doc.ingestion_status === "failed") return "Failed to ingest";
  if (doc.ingestion_status === "processing") return "Still processing";
  return null;
}

function StatusDot({ status }: { status: IngestionStatus }) {
  const styles: Record<IngestionStatus, string> = {
    processing: "bg-warning",
    ready: "bg-success",
    failed: "bg-destructive",
  };
  return <span className={`h-2 w-2 shrink-0 rounded-full ${styles[status]}`} title={status} />;
}

export function DeskView() {
  const [desk, setDesk] = useState<DeskRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<DeskFilter | null>(null);

  const refresh = useCallback(() => {
    getDesk()
      .then((result) => {
        setDesk(result);
        setError(null);
      })
      .catch(() => setError("Could not load your desk."));
  }, []);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  const continueDocs = useMemo(() => {
    if (!desk) return [];
    let list = desk.documents;
    if (filter === "ready") list = list.filter((d) => d.ingestion_status === "ready");
    else if (filter === "notes") list = list.filter((d) => d.has_notes);
    else if (filter === "articles") list = list.filter((d) => d.has_article);
    else if (!filter) list = list.filter((d) => d.ingestion_status !== "failed");
    return sortForContinue(list).slice(0, 8);
  }, [desk, filter]);

  const attentionDocs = useMemo(() => {
    if (!desk) return [];
    return sortForContinue(desk.documents).filter((d) => attentionReason(d) !== null);
  }, [desk]);

  if (error && !desk) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-destructive">{error}</p>
      </main>
    );
  }

  if (!desk) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">Loading your desk...</p>
      </main>
    );
  }

  if (desk.papers === 0) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <div className="max-w-sm text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-primary/10">
            <BookOpen className="h-6 w-6 text-primary" />
          </div>
          <h1 className="mb-2 text-xl font-semibold text-foreground">Your desk is empty</h1>
          <p className="mb-5 text-sm text-muted-foreground">
            Upload a paper to start reading, taking notes, and drafting an article.
          </p>
          <div className="flex justify-center">
            <UploadButton layout="toolbar" onUploaded={refresh} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">PDF or an arXiv link, up to 100 pages / 20MB.</p>
        </div>
      </main>
    );
  }

  const stats: { key: DeskFilter; label: string; value: number; icon: typeof FileText }[] = [
    { key: "papers", label: "Papers", value: desk.papers, icon: FileText },
    { key: "ready", label: "Ready", value: desk.ready, icon: BookOpen },
    { key: "notes", label: "Notes", value: desk.notes_started, icon: PenLine },
    { key: "articles", label: "Articles", value: desk.articles_drafted, icon: ScrollText },
  ];

  return (
    <main className="h-full overflow-y-auto p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Desk</h1>
            <p className="mt-1 text-sm text-muted-foreground">Continue a paper, or add one.</p>
          </div>
          <UploadButton layout="toolbar" onUploaded={refresh} />
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((stat) => {
            const active = filter === stat.key;
            const Icon = stat.icon;
            return (
              <button
                key={stat.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(active ? null : stat.key)}
                className={`rounded-md border px-3 py-3 text-left transition-colors ${
                  active
                    ? "border-primary bg-primary/10"
                    : "border-border bg-card hover:bg-accent"
                }`}
              >
                <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" />
                  {stat.label}
                </p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">{stat.value}</p>
              </button>
            );
          })}
        </div>

        <div
          className={`grid min-h-0 gap-4 ${
            attentionDocs.length > 0 ? "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : "grid-cols-1"
          }`}
        >
          <section className="rounded-md border border-border bg-card p-4">
            <h2 className="mb-3 text-sm font-medium text-foreground">
              {filter ? stats.find((s) => s.key === filter)?.label : "Continue"}
            </h2>
            {continueDocs.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing in this list yet.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {continueDocs.map((doc) => (
                  <PaperRow key={doc.id} doc={doc} onChanged={refresh} />
                ))}
              </ul>
            )}
          </section>

          {attentionDocs.length > 0 && (
            <section className="rounded-md border border-border bg-card p-4">
              <h2 className="mb-3 text-sm font-medium text-foreground">Needs attention</h2>
              <ul className="flex flex-col gap-1">
                {attentionDocs.map((doc) => (
                  <PaperRow key={doc.id} doc={doc} detail={attentionReason(doc) ?? undefined} onChanged={refresh} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

function PaperRow({
  doc,
  detail,
  onChanged,
}: {
  doc: DeskDocument;
  detail?: string;
  onChanged: () => void;
}) {
  const marks = [
    doc.has_notes ? "Notes" : doc.ingestion_status === "ready" ? "No notes" : null,
    doc.has_article ? "Article" : null,
  ].filter(Boolean);

  const content = (
    <>
      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{doc.title}</span>
      {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
      {!detail && marks.length > 0 && (
        <span className="shrink-0 text-xs text-muted-foreground">{marks.join(" · ")}</span>
      )}
      <StatusDot status={doc.ingestion_status} />
    </>
  );

  const rowClass =
    "flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm text-foreground transition-colors hover:bg-accent";

  return (
    <li className="flex items-center gap-0.5">
      <Link href={`/documents/${doc.id}`} className={rowClass}>
        {content}
      </Link>
      <DocumentMenu
        documentId={doc.id}
        title={doc.title}
        onRenamed={onChanged}
        onDeleted={onChanged}
      />
    </li>
  );
}
