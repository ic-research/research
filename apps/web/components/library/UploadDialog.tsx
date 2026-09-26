"use client";

import { FileText, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type DragEvent, type FormEvent } from "react";

import { Modal } from "@/components/ui/Modal";
import { ProjectSummary, DocumentSummary, UploadError, uploadDocument } from "@/lib/api";

function isPdfFile(file: File) {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UploadDialog({
  onClose,
  onUploaded,
  projectId,
}: {
  onClose: () => void;
  onUploaded: (result: { project: ProjectSummary; document: DocumentSummary }) => void;
  projectId?: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();
  const urlInputId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function chooseFile(next: File | null) {
    setError(null);
    if (!next) {
      setFile(null);
      return;
    }
    if (!isPdfFile(next)) {
      setFile(null);
      setError("Choose a PDF file.");
      return;
    }
    setFile(next);
    setUrl("");
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    const next = event.dataTransfer.files[0];
    if (next) chooseFile(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = url.trim();
    if (!file && !trimmed) {
      setError("Choose a PDF file or paste an arXiv link.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const result = await uploadDocument(file ? { file } : { url: trimmed }, projectId);
      onUploaded(result);
      onClose();
      router.push(`/projects/${result.project.id}?paper=${result.document.id}`);
    } catch (err) {
      setError(err instanceof UploadError ? err.message : "Could not add this paper. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal kicker="Project" title="Add a paper" onClose={() => !busy && onClose()} size="lg">
      <form onSubmit={submit}>
        <label
          htmlFor={fileInputId}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            if (event.currentTarget.contains(event.relatedTarget as Node)) return;
            setDragging(false);
          }}
          onDrop={handleDrop}
          className={`flex cursor-pointer flex-col items-center rounded-md border border-dashed px-4 py-8 text-center transition-colors ${
            dragging
              ? "border-primary bg-primary/10"
              : "border-border bg-muted/40 hover:bg-accent"
          }`}
        >
          {file ? (
            <>
              <FileText className="h-5 w-5 text-muted-foreground" />
              <span className="mt-2 max-w-full truncate text-sm font-medium text-foreground">{file.name}</span>
              <span className="mt-1 text-xs text-muted-foreground">PDF · {formatSize(file.size)}</span>
            </>
          ) : (
            <>
              <Upload className="h-5 w-5 text-muted-foreground" />
              <span className="mt-2 text-sm text-foreground">Drop a PDF here, or browse</span>
              <span className="mt-1 text-xs text-muted-foreground">Up to 100 pages / 20MB</span>
            </>
          )}
          <input
            id={fileInputId}
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            disabled={busy}
            onChange={(event) => {
              chooseFile(event.target.files?.[0] ?? null);
              event.target.value = "";
            }}
            className="sr-only"
          />
        </label>

        <div className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-border" />
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">or</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <label htmlFor={urlInputId} className="block">
          <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground">
            arXiv link
          </span>
          <input
            id={urlInputId}
            value={url}
            disabled={busy}
            placeholder="https://arxiv.org/abs/1706.03762"
            onChange={(event) => {
              setUrl(event.target.value);
              if (event.target.value) setFile(null);
              setError(null);
            }}
            className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none disabled:opacity-50"
          />
        </label>

        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

        <div className="mt-8 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || (!file && !url.trim())}
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {busy ? "Adding…" : "Add"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
