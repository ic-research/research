"use client";

import { ChevronRight, FileText, FolderOpen, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useToast } from "@/components/toast/ToastProvider";
import {
  ImportError,
  LibraryCategory,
  type ImportCategory,
  type ImportCounts,
  type ImportFileListed,
  type ImportSummary,
  type UnfiledTarget,
  cancelImport,
  getLibrary,
  startImport,
  summariseImport,
  uploadImportFile,
} from "@/lib/api";
import {
  EXPORT_EXTENSIONS,
  exportStem,
  exportsIn,
  formatBytes,
  formatLabel,
  isExport,
  listPdfs,
  pathOf,
  plural,
} from "@/lib/imports";

// PDFs uploaded at once: enough to keep the connection busy, few enough
// that a refused one is reported while the rest carry on.
const PARALLEL_UPLOADS = 3;
// Subcategories listed under a category before "N more".
const CHILDREN_SHOWN = 6;
// Entries that can't be imported, listed before the report takes over.
const REFUSALS_SHOWN = 50;

type Phase =
  | { kind: "choose" }
  | { kind: "pick"; exports: File[]; files: File[] }
  | {
      kind: "reading";
      name: string;
      done: number;
      total: number;
      bytes: number;
      totalBytes: number;
    }
  | { kind: "summarising"; name: string }
  | { kind: "summary" }
  | { kind: "uploading"; done: number; total: number; bytes: number; totalBytes: number }
  | { kind: "starting" };

type TargetChoice = "new" | "existing" | "none";

const noChange = () => () => undefined;

/** False in the server's markup and until hydration: a file chosen before
 * then would reach no change handler, so the inputs wait for it. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noChange,
    () => true,
    () => false,
  );
}

interface Progress {
  done: number;
  total: number;
  bytes: number;
  totalBytes: number;
}

/** Importing from Zotero or Mendeley (specs/015-reference-manager-import,
 * plan.md decision 9): choose an export folder or file, see what the
 * import will do, then upload the PDFs it needs and start it. */
export function ImportView() {
  const router = useRouter();
  const { showToast } = useToast();
  const folderRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  // The chosen folder's PDFs by their listed path; empty for a lone file.
  const [pdfs, setPdfs] = useState<Map<string, File>>(() => new Map());
  const [loneFile, setLoneFile] = useState(false);
  const [categories, setCategories] = useState<LibraryCategory[]>([]);
  const [target, setTarget] = useState<TargetChoice>("none");
  const [newName, setNewName] = useState("");
  const [existingId, setExistingId] = useState("");
  // An upload stopped partway: starting again carries on from there.
  const [resuming, setResuming] = useState(false);
  // Paths already uploaded, so a retry after a lost connection carries on.
  const uploaded = useRef<Set<string>>(new Set());
  const refused = useRef<string[]>([]);
  const stop = useRef<AbortController | null>(null);
  const hydrated = useHydrated();

  useEffect(() => {
    getLibrary()
      .then((library) => setCategories(library.categories))
      .catch(() => setCategories([]));
  }, []);

  // Leaving while PDFs upload would stop them: the browser asks first.
  const uploading = phase.kind === "uploading" || phase.kind === "reading";
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  function backToChoose(message: string | null = null) {
    setSummary(null);
    setPdfs(new Map());
    setPhase({ kind: "choose" });
    setError(message);
  }

  /** Throws the summary away: nothing was added, so this only tidies up. */
  function discard() {
    if (summary) void cancelImport(summary.id).catch(() => undefined);
  }

  function chooseFolder(files: File[]) {
    setError(null);
    if (files.length === 0) return;
    const folder = pathOf(files[0]).split("/")[0];
    const found = exportsIn(files);
    if (found.length === 0) {
      setError(
        `There’s no BibTeX, RIS or Zotero RDF file in “${folder}”. Choose the folder the export was saved in, or the export file itself.`,
      );
      return;
    }
    if (found.length > 1) {
      setPhase({ kind: "pick", exports: found, files });
      return;
    }
    void readFolder(found[0], files);
  }

  async function readFolder(exportFile: File, files: File[]) {
    const pdfFiles = files.filter((file) => file.name.toLowerCase().endsWith(".pdf"));
    const totalBytes = pdfFiles.reduce((sum, file) => sum + file.size, 0);
    const controller = new AbortController();
    stop.current = controller;
    setPhase({
      kind: "reading",
      name: exportFile.name,
      done: 0,
      total: pdfFiles.length,
      bytes: 0,
      totalBytes,
    });
    try {
      const manifest = await listPdfs(
        files,
        (done, bytes) =>
          setPhase((current) =>
            current.kind === "reading" ? { ...current, done, bytes } : current,
          ),
        controller.signal,
      );
      const byPath = new Map(files.map((file) => [pathOf(file), file]));
      await summarise(exportFile, manifest, byPath, false);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") backToChoose();
      else
        backToChoose(
          "Couldn’t read the PDFs in this folder. Check they’re readable, then try again.",
        );
    }
  }

  function chooseFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (!isExport(file)) {
      setError("Choose a BibTeX (.bib), RIS (.ris) or Zotero RDF (.rdf) file.");
      return;
    }
    void summarise(file, [], new Map(), true);
  }

  async function summarise(
    exportFile: File,
    manifest: ImportFileListed[],
    byPath: Map<string, File>,
    alone: boolean,
  ) {
    setPhase({ kind: "summarising", name: exportFile.name });
    try {
      const result = await summariseImport(exportFile, manifest);
      setSummary(result);
      setPdfs(byPath);
      setLoneFile(alone);
      // Zotero's own unfiled items stay unfiled; an export without folders
      // is kept together under its own name.
      setTarget(result.has_folders ? "none" : "new");
      setNewName(exportStem(result.source_name) || "Imported");
      setExistingId("");
      uploaded.current = new Set();
      refused.current = [];
      setResuming(false);
      setError(null);
      setPhase({ kind: "summary" });
    } catch (err) {
      backToChoose(err instanceof ImportError ? err.message : "Couldn’t read this export.");
    }
  }

  function unfiledTarget(): UnfiledTarget {
    if (!summary || summary.unfiled_entries === 0) return null;
    if (target === "new") return { new_category: newName.trim() };
    if (target === "existing") return { category_id: existingId };
    return null;
  }

  async function upload(current: ImportSummary, signal: AbortSignal) {
    const needed = current.needed_files.filter((path) => pdfs.has(path));
    const sizes = needed.map((path) => pdfs.get(path)!.size);
    const progress: Progress = {
      done: 0,
      total: needed.length,
      bytes: 0,
      totalBytes: sizes.reduce((sum, size) => sum + size, 0),
    };
    needed.forEach((path, index) => {
      if (uploaded.current.has(path)) {
        progress.done += 1;
        progress.bytes += sizes[index];
      }
    });
    setPhase({ kind: "uploading", ...progress });
    const queue = needed.filter((path) => !uploaded.current.has(path));
    // Once one fails, the others finish the file they're on and stop there,
    // leaving the page to say what went wrong.
    let failed = false;
    async function worker() {
      for (let path = queue.shift(); path !== undefined && !failed; path = queue.shift()) {
        const file = pdfs.get(path)!;
        try {
          await uploadImportFile(current.id, path, file, signal);
        } catch (err) {
          // A refused PDF is looked for online instead; a lost connection
          // or a stop ends the upload.
          if (signal.aborted || !(err instanceof ImportError) || err.offline) {
            failed = true;
            throw err;
          }
          refused.current.push(path);
        }
        uploaded.current.add(path);
        progress.done += 1;
        progress.bytes += file.size;
        if (!failed) setPhase({ kind: "uploading", ...progress });
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, queue.length) }, worker));
  }

  async function begin() {
    if (!summary) return;
    setError(null);
    const controller = new AbortController();
    stop.current = controller;
    try {
      if (summary.needed_files.length > 0) await upload(summary, controller.signal);
      setPhase({ kind: "starting" });
      await startImport(summary.id, unfiledTarget());
    } catch (err) {
      if (controller.signal.aborted) return;
      setResuming(summary.needed_files.length > 0);
      setPhase({ kind: "summary" });
      setError(
        err instanceof ImportError && !err.offline
          ? err.message
          : "The upload stopped: the server couldn’t be reached. Check it’s running, then carry on from where it stopped.",
      );
      return;
    }
    const skipped = refused.current.length;
    showToast(
      `Importing from “${summary.source_name}”. It carries on if you leave the library.` +
        (skipped > 0
          ? ` ${plural(skipped, "PDF")} couldn’t be uploaded, so ${skipped === 1 ? "it’s" : "they’re"} looked for online.`
          : ""),
      "success",
    );
    router.push("/library");
  }

  function stopUploading() {
    stop.current?.abort();
    discard();
    router.push("/library");
  }

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 pb-16">
        <header className="sticky top-0 z-10 border-b border-border bg-background pb-4 pt-6">
          <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground">
            <Link
              href="/library"
              className="rounded-[3px] font-normal text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Library
            </Link>
            <span className="font-normal text-muted-foreground"> › </span>
            Import from Zotero or Mendeley
          </h1>
        </header>

        {/* Kept mounted, so a summary can switch to choosing the folder. */}
        {hydrated && (
          <>
            <input
              ref={folderRef}
              {...{ webkitdirectory: "" }}
              type="file"
              multiple
              aria-hidden
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (summary) discard();
                chooseFolder(files);
              }}
            />
            <input
              ref={fileRef}
              type="file"
              accept={EXPORT_EXTENSIONS.join(",")}
              aria-hidden
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                chooseFile(file);
              }}
            />
          </>
        )}
        <div className="max-w-2xl pt-10">
          {phase.kind === "choose" && (
            <ChooseStep
              error={error}
              onFolder={() => folderRef.current?.click()}
              onFile={() => fileRef.current?.click()}
            />
          )}
          {phase.kind === "pick" && (
            <PickExport
              exports={phase.exports}
              onPick={(file) => void readFolder(file, phase.files)}
              onBack={() => backToChoose()}
            />
          )}
          {phase.kind === "reading" && (
            <Working
              title={`Reading the PDFs beside “${phase.name}”`}
              detail={`${phase.done.toLocaleString()} of ${plural(phase.total, "PDF")} · ${formatBytes(phase.bytes)} of ${formatBytes(phase.totalBytes)}`}
              value={phase.totalBytes ? phase.bytes / phase.totalBytes : 1}
              note="Each PDF is fingerprinted here, so the summary can tell which are already in your library. Nothing is uploaded yet."
              onStop={() => stop.current?.abort()}
              stopLabel="Stop"
            />
          )}
          {phase.kind === "summarising" && (
            <Working
              title={`Reading “${phase.name}”`}
              detail="Matching each entry against your library…"
            />
          )}
          {(phase.kind === "summary" || phase.kind === "starting") && summary && (
            <SummaryStep
              summary={summary}
              loneFile={loneFile}
              categories={categories}
              target={target}
              newName={newName}
              existingId={existingId}
              onTarget={setTarget}
              onNewName={setNewName}
              onExistingId={setExistingId}
              uploadBytes={summary.needed_files.reduce(
                (sum, path) => sum + (pdfs.get(path)?.size ?? 0),
                0,
              )}
              resuming={resuming}
              starting={phase.kind === "starting"}
              error={error}
              onStart={() => void begin()}
              onChooseFolder={() => folderRef.current?.click()}
              onCancel={() => {
                discard();
                router.push("/library");
              }}
            />
          )}
          {phase.kind === "uploading" && (
            <Working
              title="Uploading the PDFs"
              detail={`${phase.done.toLocaleString()} of ${plural(phase.total, "PDF")} · ${formatBytes(phase.bytes)} of ${formatBytes(phase.totalBytes)}`}
              value={phase.totalBytes ? phase.bytes / phase.totalBytes : 1}
              note="Keep this page open until the upload is done. The import then starts and carries on without it."
              onStop={stopUploading}
              stopLabel="Stop and cancel the import"
            />
          )}
        </div>
      </div>
    </main>
  );
}

const SECONDARY_BUTTON =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const PRIMARY_BUTTON =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";
const QUIET_BUTTON =
  "inline-flex h-8 shrink-0 items-center rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function ChooseStep({
  error,
  onFolder,
  onFile,
}: {
  error: string | null;
  onFolder: () => void;
  onFile: () => void;
}) {
  return (
    <section>
      <p className="max-w-[60ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
        Bring in a library exported from Zotero or Mendeley. Each entry becomes a paper with its
        details, notes and tags, and folders become categories. You&rsquo;ll see what the import
        will do before anything is added.
      </p>

      <ul className="mt-8 divide-y divide-border/70 border-y border-border/70">
        <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
          <div className="min-w-0 flex-1 basis-72">
            <p className="text-sm font-medium text-foreground">An export folder</p>
            <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
              The export file with the folder of PDFs saved beside it. The PDFs come too.
            </p>
          </div>
          <button type="button" onClick={onFolder} className={PRIMARY_BUTTON}>
            <FolderOpen aria-hidden className="h-3.5 w-3.5" />
            Choose folder…
          </button>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
          <div className="min-w-0 flex-1 basis-72">
            <p className="text-sm font-medium text-foreground">An export file</p>
            <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
              BibTeX, RIS or Zotero RDF on its own. Papers are looked for online by their DOI or
              arXiv ID.
            </p>
          </div>
          <button type="button" onClick={onFile} className={SECONDARY_BUTTON}>
            <FileText aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            Choose file…
          </button>
        </li>
      </ul>

      {error && (
        <p role="alert" className="mt-4 max-w-[60ch] text-sm text-destructive">
          {error}
        </p>
      )}

      <h2 className="mt-12 text-sm font-medium text-foreground">Exporting your library</h2>
      <dl className="mt-3 grid gap-x-8 gap-y-4 text-[0.8125rem] leading-relaxed sm:grid-cols-[6rem_minmax(0,1fr)]">
        <dt className="font-medium text-foreground">Zotero</dt>
        <dd className="-mt-3 text-muted-foreground sm:mt-0">
          File › Export Library…, then choose <span className="text-foreground">Zotero RDF</span> to
          keep folders and notes, and tick <span className="text-foreground">Export Files</span>.
          BibTeX works too, without the folders.
        </dd>
        <dt className="font-medium text-foreground">Mendeley</dt>
        <dd className="-mt-3 text-muted-foreground sm:mt-0">
          Select the references, then export them as BibTeX or RIS. Mendeley&rsquo;s exports
          don&rsquo;t include PDFs, so free copies are looked for online.
        </dd>
      </dl>
      <p className="mt-8 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
        Your export and PDFs go only to this app. The only lookups made are the ones adding an arXiv
        or DOI link already makes.
      </p>
    </section>
  );
}

function PickExport({
  exports,
  onPick,
  onBack,
}: {
  exports: File[];
  onPick: (file: File) => void;
  onBack: () => void;
}) {
  return (
    <section>
      <h2 className="text-base font-medium text-foreground">
        This folder has {exports.length} exports. Which one?
      </h2>
      <ul className="mt-5 divide-y divide-border/70 border-y border-border/70">
        {exports.map((file) => (
          <li key={pathOf(file)}>
            <button
              type="button"
              onClick={() => onPick(file)}
              className="flex w-full items-baseline justify-between gap-6 px-2 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
            >
              <span className="min-w-0 truncate text-sm text-foreground">{pathOf(file)}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {formatBytes(file.size)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onBack} className={`${QUIET_BUTTON} -ml-3 mt-4`}>
        Choose something else
      </button>
    </section>
  );
}

function Working({
  title,
  detail,
  value,
  note,
  onStop,
  stopLabel,
}: {
  title: string;
  detail: string;
  /** 0 to 1; none while there's nothing to measure. */
  value?: number;
  note?: string;
  onStop?: () => void;
  stopLabel?: string;
}) {
  const percent = value === undefined ? undefined : Math.round(Math.min(1, value) * 100);
  return (
    <section aria-live="polite">
      <h2 className="flex items-center gap-2 text-base font-medium text-foreground">
        <LoaderCircle
          aria-hidden
          className="h-4 w-4 text-muted-foreground motion-safe:animate-spin"
        />
        {title}
      </h2>
      {percent !== undefined && (
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="mt-5 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <p className="mt-3 text-sm tabular-nums text-muted-foreground">{detail}</p>
      {note && (
        <p className="mt-6 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
          {note}
        </p>
      )}
      {onStop && (
        <button type="button" onClick={onStop} className={`${QUIET_BUTTON} -ml-3 mt-4`}>
          {stopLabel}
        </button>
      )}
    </section>
  );
}

// What happens to the entries, in the order the import takes them. Each
// row's swatch is its share of the bar above the list.
const PLAN_ROWS: {
  key: keyof Omit<ImportCounts, "entries">;
  label: string;
  note: string;
  swatch: string;
}[] = [
  {
    key: "export_pdf",
    label: "Added from the export’s PDFs",
    note: "Processed like uploads, with the export’s details.",
    swatch: "bg-primary",
  },
  {
    key: "find_online",
    label: "Looked for online",
    note: "A free copy, by DOI or arXiv ID. Any not found are listed in the report.",
    swatch: "bg-primary/45",
  },
  {
    key: "matches_library",
    label: "Already in your library",
    note: "Not added again: filed into the categories and given their notes.",
    swatch: "bg-muted-foreground/60",
  },
  {
    key: "matches_entry",
    label: "Repeated in this export",
    note: "One paper, filed under each entry’s categories.",
    swatch: "bg-muted-foreground/35",
  },
  {
    key: "cannot_import",
    label: "Can’t be imported",
    note: "Listed below with the reason.",
    swatch: "bg-destructive/70",
  },
];

function SummaryStep({
  summary,
  loneFile,
  categories,
  target,
  newName,
  existingId,
  onTarget,
  onNewName,
  onExistingId,
  uploadBytes,
  resuming,
  starting,
  error,
  onStart,
  onChooseFolder,
  onCancel,
}: {
  summary: ImportSummary;
  loneFile: boolean;
  categories: LibraryCategory[];
  target: TargetChoice;
  newName: string;
  existingId: string;
  onTarget: (choice: TargetChoice) => void;
  onNewName: (name: string) => void;
  onExistingId: (id: string) => void;
  uploadBytes: number;
  resuming: boolean;
  starting: boolean;
  error: string | null;
  onStart: () => void;
  onChooseFolder: () => void;
  onCancel: () => void;
}) {
  const { counts } = summary;
  const importable = counts.entries - counts.cannot_import;
  const needed = summary.needed_files.length;
  const rows = PLAN_ROWS.filter((row) => counts[row.key] > 0);
  const targetValid =
    summary.unfiled_entries === 0 ||
    target === "none" ||
    (target === "new" && newName.trim().length > 0 && newName.trim().length <= 100) ||
    (target === "existing" && existingId !== "");
  const action =
    importable === 0
      ? "Nothing to import"
      : needed > 0
        ? `${resuming ? "Carry on uploading" : `Upload ${plural(needed, "PDF")}`} and import`
        : `Import ${plural(importable, "entry", "entries")}`;

  return (
    <section>
      <h2 className="text-balance font-serif text-2xl font-medium text-foreground">
        {plural(counts.entries, "entry", "entries")} in{" "}
        <span className="break-words">{summary.source_name}</span>
      </h2>
      <p className="mt-1.5 text-sm text-muted-foreground">
        {formatLabel(summary.format)} export · nothing has been added yet
      </p>

      {loneFile && (counts.find_online > 0 || counts.cannot_import > 0) && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-md bg-muted/60 px-3.5 py-2.5 text-[0.8125rem] leading-relaxed text-foreground">
          <p className="min-w-0 flex-1 basis-64">
            Only the file was chosen, so no PDFs come with it. If the export was saved with its
            files, choose its folder to bring them.
          </p>
          <button type="button" onClick={onChooseFolder} className={SECONDARY_BUTTON}>
            <FolderOpen aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            Choose folder…
          </button>
        </div>
      )}

      <div aria-hidden className="mt-7 flex h-1.5 gap-px overflow-hidden rounded-full bg-muted">
        {rows.map((row) => (
          <span
            key={row.key}
            className={row.swatch}
            style={{ flexGrow: counts[row.key], flexBasis: 0, minWidth: 3 }}
          />
        ))}
      </div>
      <dl className="mt-4 divide-y divide-border/70">
        {rows.map((row) => (
          <div key={row.key} className="flex items-start gap-3 py-2.5">
            <span
              aria-hidden
              className={`mt-[0.4rem] h-2 w-2 shrink-0 rounded-[2px] ${row.swatch}`}
            />
            <dt className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{row.label}</span>
              <span className="mt-0.5 block text-[0.8125rem] leading-relaxed text-muted-foreground">
                {row.note}
              </span>
            </dt>
            <dd className="shrink-0 pt-px text-sm tabular-nums text-foreground">
              {counts[row.key].toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
      {summary.to_process > 0 && (
        <p className="mt-4 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
          {counts.find_online > 0 ? "Up to " : ""}
          <span className="tabular-nums text-foreground">
            {plural(summary.to_process, "new paper")}
          </span>{" "}
          will be read and embedded with your configured model, as uploads are.
        </p>
      )}

      {summary.categories.length > 0 && (
        <CategoriesPlanned categories={summary.categories} folded={summary.folded} />
      )}

      {summary.unfiled_entries > 0 && importable > 0 && (
        <UnfiledChoice
          count={summary.unfiled_entries}
          hasFolders={summary.has_folders}
          categories={categories}
          target={target}
          newName={newName}
          existingId={existingId}
          onTarget={onTarget}
          onNewName={onNewName}
          onExistingId={onExistingId}
        />
      )}

      {summary.cannot_import.length > 0 && <Refusals entries={summary.cannot_import} />}

      <div className="mt-10 border-t border-border pt-5">
        {needed > 0 && importable > 0 && (
          <p className="mb-4 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
            The {plural(needed, "PDF")} ({formatBytes(uploadBytes)}) upload from this page, so keep
            it open until they&rsquo;re done. The import then carries on without it, and its
            progress shows in the library.
          </p>
        )}
        {error && (
          <p role="alert" className="mb-4 max-w-[60ch] text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={starting} className={QUIET_BUTTON}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onStart}
            disabled={starting || importable === 0 || !targetValid}
            className={PRIMARY_BUTTON}
          >
            {starting && (
              <LoaderCircle aria-hidden className="h-3.5 w-3.5 motion-safe:animate-spin" />
            )}
            {starting ? "Starting…" : action}
          </button>
        </div>
      </div>
    </section>
  );
}

function SectionTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mt-10">
      <h3 className="text-sm font-medium text-foreground">{children}</h3>
      {note && (
        <p className="mt-1 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}

function CategoriesPlanned({
  categories,
  folded,
}: {
  categories: ImportCategory[];
  folded: ImportSummary["folded"];
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const tops = categories.filter((category) => category.parent === null);
  const made = categories.filter((category) => !category.exists).length;
  const reused = categories.length - made;
  const note = [
    made > 0 ? `${plural(made, "category", "categories")} will be made` : "",
    reused > 0 ? `${reused.toLocaleString()} already in your library will be used` : "",
  ]
    .filter(Boolean)
    .join("; ");

  return (
    <>
      <SectionTitle note={`${note.charAt(0).toUpperCase()}${note.slice(1)}.`}>
        Categories
      </SectionTitle>
      <ul aria-label="Categories" className="mt-3 border-y border-border/70">
        {tops.map((top) => {
          const children = categories.filter(
            (category) => category.parent?.toLowerCase() === top.name.toLowerCase(),
          );
          const open = expanded.has(top.name);
          const shown = open ? children : children.slice(0, CHILDREN_SHOWN);
          return (
            <li key={top.name} className="border-b border-border/70 py-1.5 last:border-b-0">
              <CategoryLine category={top} markNew />
              {shown.length > 0 && (
                <ul className="pb-1">
                  {shown.map((child) => (
                    <li key={child.name} className="pl-5">
                      <CategoryLine category={child} markNew={top.exists} />
                    </li>
                  ))}
                </ul>
              )}
              {children.length > shown.length && (
                <button
                  type="button"
                  onClick={() => setExpanded((current) => new Set(current).add(top.name))}
                  className="mb-1 ml-5 rounded-[3px] px-1 text-[0.8125rem] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {(children.length - shown.length).toLocaleString()} more in {top.name}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {folded.length > 0 && (
        <div className="mt-4 text-[0.8125rem] leading-relaxed text-muted-foreground">
          <p>Categories go two levels deep, so deeper folders are filed one level up:</p>
          <ul className="mt-1.5 space-y-1">
            {folded.map((fold) => (
              <li key={fold.path.join("/")} className="break-words">
                <span className="text-foreground">{fold.path.join(" › ")}</span> into{" "}
                <span className="text-foreground">{fold.into.join(" › ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** `markNew`: a subcategory of a new category is new too, so only where
 * the new part of the tree begins carries the chip. */
function CategoryLine({ category, markNew }: { category: ImportCategory; markNew: boolean }) {
  return (
    <div className="flex items-baseline gap-3 py-1 text-sm">
      <span className="min-w-0 truncate text-foreground">{category.name}</span>
      {markNew && !category.exists && (
        <span className="shrink-0 rounded-[4px] bg-primary/10 px-1.5 text-[0.6875rem] leading-[1.125rem] text-foreground">
          New
        </span>
      )}
      <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
        {plural(category.papers, "paper")}
      </span>
    </div>
  );
}

function UnfiledChoice({
  count,
  hasFolders,
  categories,
  target,
  newName,
  existingId,
  onTarget,
  onNewName,
  onExistingId,
}: {
  count: number;
  hasFolders: boolean;
  categories: LibraryCategory[];
  target: TargetChoice;
  newName: string;
  existingId: string;
  onTarget: (choice: TargetChoice) => void;
  onNewName: (name: string) => void;
  onExistingId: (id: string) => void;
}) {
  const name = useId();
  const what = plural(count, "entry", "entries");
  const option = (choice: TargetChoice, label: string, extra?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
        <input
          type="radio"
          name={name}
          checked={target === choice}
          onChange={() => onTarget(choice)}
          className="h-3.5 w-3.5 accent-[rgb(var(--primary))] dark:[color-scheme:dark]"
        />
        {label}
      </label>
      {target === choice && extra}
    </div>
  );
  const parentOf = (category: LibraryCategory) =>
    categories.find((other) => other.id === category.parent_id);

  return (
    <fieldset className="mt-10">
      <legend className="text-sm font-medium text-foreground">
        {hasFolders ? `${what} in no folder` : `Where the ${what} go`}
      </legend>
      <p className="mt-1 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
        {hasFolders
          ? "They weren’t in any folder in the export. File them together, or leave them unfiled."
          : "This export has no folders. Keep its papers together in a category, or leave them unfiled."}
      </p>
      <div className="mt-2">
        {option(
          "new",
          "A new category",
          <input
            aria-label="New category name"
            value={newName}
            maxLength={100}
            onChange={(event) => onNewName(event.target.value)}
            className="h-8 w-56 max-w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
          />,
        )}
        {categories.length > 0 &&
          option(
            "existing",
            "A category in your library",
            <select
              aria-label="Category"
              value={existingId}
              onChange={(event) => onExistingId(event.target.value)}
              className="h-8 max-w-full rounded-md border border-input bg-card px-2 text-sm text-foreground focus:border-ring focus:outline-none"
            >
              <option value="" disabled>
                Choose a category
              </option>
              {categories.map((category) => {
                const parent = parentOf(category);
                return (
                  <option key={category.id} value={category.id}>
                    {parent ? `${parent.name} › ${category.name}` : category.name}
                  </option>
                );
              })}
            </select>,
          )}
        {option("none", "Leave them unfiled")}
      </div>
    </fieldset>
  );
}

function Refusals({ entries }: { entries: ImportSummary["cannot_import"] }) {
  const shown = entries.slice(0, REFUSALS_SHOWN);
  return (
    <details className="group mt-10">
      <summary className="cursor-pointer list-none rounded-[3px] text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="-ml-0.5 mr-1 inline-block h-3.5 w-3.5 align-[-0.125rem] text-muted-foreground transition-transform group-open:rotate-90"
        />
        {plural(entries.length, "entry", "entries")} can&rsquo;t be imported
      </summary>
      <ul className="mt-3 divide-y divide-border/70 border-y border-border/70">
        {shown.map((entry) => (
          <li key={entry.id} className="py-2.5 text-sm">
            <p className="text-foreground">
              {entry.title ?? (
                <span className="text-muted-foreground">Untitled entry {entry.position + 1}</span>
              )}
            </p>
            <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
              {entry.plan_reason}
            </p>
          </li>
        ))}
      </ul>
      {entries.length > shown.length && (
        <p className="mt-2 text-[0.8125rem] text-muted-foreground">
          And {(entries.length - shown.length).toLocaleString()} more, all listed in the report.
        </p>
      )}
    </details>
  );
}
