import type { ImportFileListed, ImportSummary } from "@/lib/api";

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
