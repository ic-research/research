"use client";

import { FileText, LoaderCircle, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type DragEvent, type FormEvent } from "react";

import { useToast } from "@/components/toast/ToastProvider";
import { LibraryPicker } from "@/components/library/LibraryPicker";
import { Modal } from "@/components/ui/Modal";
import { ProjectSummary, DocumentSummary, UploadError, addLibraryPaper, uploadDocument } from "@/lib/api";

function isPdfFile(file: File) {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

// A link import is one request with no progress to report, and a DOI may
// mean trying several sources. After a moment the dialog says what it's
// doing; if a source is slow, it says so, and when the backend gives up
// (importer.IMPORT_SECONDS) — the only reason "about 2 minutes" is true.
const WORKING_HINT_MS = 3_000;
const SLOW_HINT_MS = 20_000;
const WORKING_HINT = "Finding the paper and downloading it…";
const SLOW_HINT = "Still working: the paper's source is slow to respond. This gives up after about 2 minutes.";

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UploadDialog({
  onClose,
  onUploaded,
  onAddedToLibrary,
  onAddedFromLibrary,
  projectId,
  library = false,
}: {
  onClose: () => void;
  onUploaded?: (result: { project: ProjectSummary; document: DocumentSummary }) => void;
  /** Library mode: the paper goes into the library in no project, and the
   * dialog closes without leaving the page (specs/014-paper-library). */
  onAddedToLibrary?: (document: DocumentSummary) => void;
  /** In a project: papers chosen from the library's own tab (spec 014, T014). */
  onAddedFromLibrary?: (documents: DocumentSummary[]) => void;
  projectId?: string;
  library?: boolean;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();
  const urlInputId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [dragging, setDragging] = useState(false);
  // A project's dialog also offers its library's papers (spec 014, T014).
  const [source, setSource] = useState<"new" | "library">("new");
  const [busy, setBusy] = useState(false);
  const [waitHint, setWaitHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set when the paper is already in the project, or the library: the
  // message then offers a way to open it instead of reading as a failure
  // (specs/009, FR-011; specs/014, FR-003).
  const [existing, setExisting] = useState<string | null>(null);

  function clearMessages() {
    setError(null);
    setExisting(null);
  }

  function chooseFile(next: File | null) {
    clearMessages();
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
      setError("Choose a PDF file, or paste an arXiv link, a DOI or a link to a PDF.");
      return;
    }

    setBusy(true);
    clearMessages();
    // A file is already here; only a link import waits on another site.
    const hints = file
      ? []
      : [
          window.setTimeout(() => setWaitHint(WORKING_HINT), WORKING_HINT_MS),
          window.setTimeout(() => setWaitHint(SLOW_HINT), SLOW_HINT_MS),
        ];
    try {
      if (library) {
        const document = await addLibraryPaper(file ? { file } : { url: trimmed });
        onAddedToLibrary?.(document);
        onClose();
        showToast(document.import_note ?? `Added \u201c${document.title}\u201d to your library.`, "success");
        return;
      }
      const result = await uploadDocument(file ? { file } : { url: trimmed }, projectId);
      onUploaded?.(result);
      onClose();
      // The toast lives in the root layout, so it survives the redirect.
      if (result.document.import_note) showToast(result.document.import_note, "info");
      router.push(`/projects/${result.project.id}?paper=${result.document.id}`);
    } catch (err) {
      if (!(err instanceof UploadError)) {
        setError("Could not add this paper. Please try again.");
        return;
      }
      setError(err.message);
      const targetProject = err.projectId ?? projectId;
      if (err.body.error === "already_in_library" && err.body.document_id) {
        setExisting(`/library/${err.body.document_id}`);
      } else if (err.body.error === "already_in_project" && err.body.document_id && targetProject) {
        setExisting(`/projects/${targetProject}?paper=${err.body.document_id}`);
      }
    } finally {
      hints.forEach((hint) => window.clearTimeout(hint));
      setWaitHint(null);
      setBusy(false);
    }
  }

  return (
    <Modal kicker={library ? "Library" : "Project"} title="Add a paper" onClose={() => !busy && onClose()} size="lg">
      {projectId && (
        <div role="tablist" aria-label="Where the paper comes from" className="-mt-1 mb-5 flex gap-1 border-b border-border">
          {(
            [
              ["new", "Upload or link"],
              ["library", "From your library"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={source === id}
              disabled={busy}
              onClick={() => setSource(id)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                source === id
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {projectId && source === "library" ? (
        <LibraryPicker
          projectId={projectId}
          onCancel={onClose}
          onAdded={(documents) => {
            onAddedFromLibrary?.(documents);
            onClose();
            showToast(
              documents.length === 1
                ? `Added \u201c${documents[0].title}\u201d from your library.`
                : `Added ${documents.length} papers from your library.`,
              "success",
            );
          }}
        />
      ) : (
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
            arXiv link, DOI or PDF link
          </span>
          <input
            id={urlInputId}
            value={url}
            disabled={busy}
            placeholder="arxiv.org/abs/1706.03762, 10.1038/nature14539 or https://…/paper.pdf"
            onChange={(event) => {
              setUrl(event.target.value);
              if (event.target.value) setFile(null);
              clearMessages();
            }}
            className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none disabled:opacity-50"
          />
        </label>

        {waitHint && (
          <p role="status" className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 motion-safe:animate-spin" />
            <span>{waitHint}</span>
          </p>
        )}

        {error && existing ? (
          <div
            role="status"
            className="mt-3 flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground"
          >
            <span className="min-w-0">{error}</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                router.push(existing);
              }}
              className="shrink-0 rounded-md bg-primary/15 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-primary/25"
            >
              Open paper
            </button>
          </div>
        ) : (
          error && <p className="mt-3 text-sm text-destructive">{error}</p>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-end gap-2">
          {library && (
            <Link
              href="/library/import"
              onClick={onClose}
              className="mr-auto rounded-[3px] text-sm text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Import from Zotero or Mendeley…
            </Link>
          )}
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
      )}
    </Modal>
  );
}
