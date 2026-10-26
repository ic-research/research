import type { ImportFileListed, ImportListItem, ImportProgress, ImportSummary } from "@/lib/api";

/** Reading a reference manager's export in the browser, before it's sent
 * (specs/015-reference-manager-import, plan.md decisions 2 and 9). The PDFs
 * never leave the browser until the summary says which ones are needed. */

export const EXPORT_EXTENSIONS = [".bib", ".bibtex", ".ris", ".rdf"];
/** The most a paper's PDF can be; larger ones aren't hashed or uploaded. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

const FORMAT_LABELS: Record<ImportSummary["format"], string> = {
  bibtex: "BibTeX",
  ris: "RIS",
  zotero_rdf: "Zotero RDF",
};

export function formatLabel(format: ImportSummary["format"]): string {
  return FORMAT_LABELS[format] ?? format;
}

/** A file's path inside the chosen folder, the folder's own name included,
 * as the export's PDF paths are matched against it. */
export function pathOf(file: File): string {
  return file.webkitRelativePath || file.name;
}

function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

export function isExport(file: File): boolean {
  return EXPORT_EXTENSIONS.includes(extension(file.name));
}

export function isPdf(file: File): boolean {
  return extension(file.name) === ".pdf";
}

/** The exports in a chosen folder, shallowest first: a Zotero export sits
 * beside its `files` folder. Dot-files (macOS's `._` copies) are skipped. */
export function exportsIn(files: File[]): File[] {
  const depth = (file: File) => pathOf(file).split("/").length;
  return files
    .filter((file) => isExport(file) && !file.name.startsWith("."))
    .sort((a, b) => depth(a) - depth(b) || pathOf(a).localeCompare(pathOf(b)));
}

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Lists the folder's PDFs with their SHA-256, one at a time, reporting the
 * bytes read so far. A PDF over the limit is listed unread: the summary
 * says it's too large. */
export async function listPdfs(
  files: File[],
  onProgress: (done: number, bytes: number) => void,
  signal?: AbortSignal,
): Promise<ImportFileListed[]> {
  const pdfs = files.filter((file) => isPdf(file) && !file.name.startsWith("."));
  const listed: ImportFileListed[] = [];
  let bytes = 0;
  for (const file of pdfs) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const hash = file.size > MAX_PDF_BYTES ? "" : await sha256(file);
    listed.push({ path: pathOf(file), size: file.size, sha256: hash });
    bytes += file.size;
    onProgress(listed.length, bytes);
  }
  return listed;
}

/** "My Library.bib" → "My Library", the name a new category is offered. */
export function exportStem(name: string): string {
  const base = name.split("/").at(-1) ?? name;
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).trim().slice(0, 100);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** Entries the job has settled, of all of them: what "42 of 300" counts. */
export function settled(progress: ImportProgress): number {
  return progress.imported + progress.matched + progress.not_imported;
}

export function entriesIn(progress: ImportProgress): number {
  return settled(progress) + progress.pending + progress.not_started;
}

/** "241 added, 17 already in your library, 12 not imported" — what's there. */
export function outcomeLine(progress: ImportProgress): string {
  const parts = [
    progress.imported > 0 ? `${progress.imported.toLocaleString()} added` : "",
    progress.matched > 0 ? `${progress.matched.toLocaleString()} already in your library` : "",
    progress.not_imported > 0 ? `${progress.not_imported.toLocaleString()} not imported` : "",
    progress.not_started > 0 ? `${progress.not_started.toLocaleString()} never started` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "nothing added";
}

/** "26 Oct 2026, 14:02", in the reader's own locale and time zone. */
export function importTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "2:50 PM": a time on a day already given. */
export function importClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function sameDay(a: string, b: string): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

export function doiUrl(doi: string): string {
  return `https://doi.org/${doi}`;
}

export function arxivUrl(arxivId: string): string {
  return `https://arxiv.org/abs/${arxivId}`;
}

/* --- The library's strip: which imports it shows -------------------------- */

const DISMISSED_KEY = "ic-research.dismissed-imports";
// A finished import's result shows this long, unless dismissed sooner.
export const RESULT_SHOWN_MS = 24 * 60 * 60 * 1000;

export function dismissedImports(): Set<string> {
  try {
    const value = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function dismissImport(id: string): Set<string> {
  const next = dismissedImports();
  next.add(id);
  try {
    // Only the newest are kept: older results no longer show anyway.
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-50)));
  } catch {
    /* dismissed for this visit only */
  }
  return next;
}

/** The running imports, then the newest result from the last day that
 * hasn't been dismissed. Summarised imports, never started, don't show. */
export function importsToShow(
  items: ImportListItem[],
  dismissed: Set<string>,
  now: number,
): ImportListItem[] {
  const running = items.filter((item) => item.status === "running");
  const result = items.find(
    (item) =>
      (item.status === "finished" || item.status === "cancelled") &&
      item.finished_at !== null &&
      now - new Date(item.finished_at).getTime() < RESULT_SHOWN_MS &&
      !dismissed.has(item.id),
  );
  return result ? [...running, result] : running;
}
