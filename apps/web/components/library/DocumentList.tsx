"use client";

import { FileText } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { DocumentMenu } from "@/components/library/DocumentMenu";
import { DocumentSummary, getDocumentStatus, listDocuments } from "@/lib/api";

const POLL_INTERVAL_MS = 2000;

function StatusDot({ status }: { status: DocumentSummary["ingestion_status"] }) {
  const styles: Record<DocumentSummary["ingestion_status"], string> = {
    processing: "bg-warning",
    ready: "bg-success",
    failed: "bg-destructive",
  };
  return <span className={`h-2 w-2 shrink-0 rounded-full ${styles[status]}`} title={status} />;
}

export function DocumentList({ refreshKey }: { refreshKey?: number }) {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const docs = await listDocuments();
        if (cancelled) return;
        setDocuments(docs);
        setError(null);

        // Poll status for any document still processing (research.md §1).
        const processing = docs.filter((d) => d.ingestion_status === "processing");
        for (const doc of processing) {
          getDocumentStatus(doc.id)
            .then((status) => {
              if (cancelled) return;
              setDocuments((prev) =>
                prev.map((d) =>
                  d.id === doc.id ? { ...d, ingestion_status: status.ingestion_status } : d,
                ),
              );
            })
            .catch(() => {
              /* transient poll failure — next tick retries */
            });
        }
      } catch {
        if (!cancelled) setError("Could not load your projects. Retrying...");
      }
    }

    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshKey]);

  if (error) return <p className="px-2.5 text-xs text-destructive">{error}</p>;

  if (documents.length === 0) {
    return (
      <p className="px-2.5 text-xs leading-relaxed text-muted-foreground">
        No papers yet. Use Upload to add one.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-1">
      {documents.map((doc) => {
        const isActive = pathname === `/documents/${doc.id}`;

        return (
          <li key={doc.id} className="group flex items-center gap-0.5">
            <Link
              href={`/documents/${doc.id}`}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                isActive
                  ? "bg-sidebar-accent font-medium text-foreground"
                  : "text-sidebar-foreground hover:bg-sidebar-accent"
              }`}
            >
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{doc.title}</span>
              <StatusDot status={doc.ingestion_status} />
            </Link>
            <DocumentMenu
              documentId={doc.id}
              title={doc.title}
              onRenamed={(title) =>
                setDocuments((prev) => prev.map((item) => (item.id === doc.id ? { ...item, title } : item)))
              }
              onDeleted={() => {
                setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
                if (pathname === `/documents/${doc.id}`) router.push("/");
              }}
            />
          </li>
        );
      })}
    </ul>
  );
}
