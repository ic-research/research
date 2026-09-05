"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { DocumentSummary, getDocumentStatus, listDocuments } from "@/lib/api";

const POLL_INTERVAL_MS = 2000;

function StatusBadge({ status }: { status: DocumentSummary["ingestion_status"] }) {
  const styles: Record<DocumentSummary["ingestion_status"], string> = {
    processing: "bg-yellow-100 text-yellow-800",
    ready: "bg-green-100 text-green-800",
    failed: "bg-red-100 text-red-800",
  };
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${styles[status]}`}>
      {status}
    </span>
  );
}

export function DocumentList({ refreshKey }: { refreshKey?: number }) {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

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
        if (!cancelled) setError("Could not load your library. Retrying...");
      }
    }

    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshKey]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;

  if (documents.length === 0) {
    return <p className="text-sm text-gray-500">No documents yet — upload your first paper above.</p>;
  }

  return (
    <ul className="divide-y divide-gray-200">
      {documents.map((doc) => (
        <li key={doc.id} className="flex items-center justify-between py-3">
          <Link
            href={`/documents/${doc.id}`}
            className={
              doc.ingestion_status === "ready"
                ? "text-gray-900 hover:underline"
                : "pointer-events-none text-gray-400"
            }
          >
            {doc.title}
          </Link>
          <StatusBadge status={doc.ingestion_status} />
        </li>
      ))}
    </ul>
  );
}
