"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { UploadDialog } from "@/components/library/UploadDialog";
import { DocumentSummary, ProjectSummary } from "@/lib/api";

export function UploadButton({
  onUploaded,
  layout = "sidebar",
  projectId,
}: {
  onUploaded: (result?: { project: ProjectSummary; document: DocumentSummary }) => void;
  layout?: "sidebar" | "toolbar";
  projectId?: string;
}) {
  const [open, setOpen] = useState(false);
  const isToolbar = layout === "toolbar";

  return (
    <div className={isToolbar ? "flex flex-col items-end" : undefined}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          isToolbar
            ? "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
            : "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent"
        }
      >
        <Plus className={`shrink-0 ${isToolbar ? "h-3.5 w-3.5" : "h-4 w-4 text-muted-foreground"}`} />
        Upload
      </button>
      {open && (
        <UploadDialog projectId={projectId} onClose={() => setOpen(false)} onUploaded={onUploaded} />
      )}
    </div>
  );
}
