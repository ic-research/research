"use client";

import {
  ArrowLeft,
  LoaderCircle,
  PanelRightClose,
  PanelRightOpen,
  RotateCw,
  TextQuote,
  TriangleAlert,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { PaperDetails } from "@/components/paper/PaperDetails";
import { PaperHighlights } from "@/components/paper/PaperHighlights";
import { PaperNotes } from "@/components/paper/PaperNotes";
import { useToast } from "@/components/toast/ToastProvider";
import {
  DocumentDetail,
  DocumentLoadError,
  LibraryCategory,
  ProjectSummary,
  StoredHighlight,
  getDocument,
  getDocumentFileUrl,
  getDocumentStatus,
  getLibrary,
  listProjects,
  retryDocument,
} from "@/lib/api";

const PdfViewer = dynamic(
  () => import("@/components/viewer/PdfViewer").then((mod) => mod.PdfViewer),
  {
    ssr: false,
    loading: () => <p className="p-4 text-sm text-muted-foreground">Loading viewer…</p>,
  },
);

const POLL_INTERVAL_MS = 2000;
// A details lookup started by opening the paper: checked a few times, then left.
const LOOKUP_CHECK_MS = 3000;
const LOOKUP_CHECKS = 5;
const PANEL_STORAGE_KEY = "ic-research.paper-panel";

// From here the panel sits beside the paper; below, it would cover it.
const PANEL_BESIDE_QUERY = "(min-width: 1280px)";

function panelFitsBeside(): boolean {
  return window.matchMedia(PANEL_BESIDE_QUERY).matches;
}

/** Remembered beside the paper; below that it starts closed, paper first. */
function storedPanelOpen(): boolean {
  try {
    if (!panelFitsBeside()) return false;
    return localStorage.getItem(PANEL_STORAGE_KEY) !== "closed";
  } catch {
    return true;
  }
}

const NOOP = () => {};

type PanelTab = "details" | "notes" | "highlights";
const PANEL_TABS: { id: PanelTab; label: string }[] = [
  { id: "details", label: "Details" },
  { id: "notes", label: "Notes" },
  { id: "highlights", label: "Highlights" },
];

/**
 * A paper's own screen, outside any project (specs/014-paper-library, User
 * Story 4, FR-011): the paper in the viewer, without Ask (Chat stays in
 * projects), and a side panel of its details that collapses, remembered per
 * browser. `?page=` opens it at a page and `?section=` names where a search
 * passage is.
 */
export function PaperScreen({ paperId }: { paperId: string }) {
  const { showToast } = useToast();
  const searchParams = useSearchParams();
  const requestedPage = Number.parseInt(searchParams.get("page") ?? "", 10);
  const initialPage =
    Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : undefined;
  const requestedSection = searchParams.get("section");
  const [paper, setPaper] = useState<DocumentDetail | null>(null);
  // Not in the library (a 404), or couldn't be loaded at all.
  const [failure, setFailure] = useState<"missing" | "unreachable" | null>(null);
  const [categories, setCategories] = useState<LibraryCategory[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  // Stored per browser; the panel renders only once the paper has loaded,
  // so reading storage here can't make the server's markup disagree.
  const [panelOpen, setPanelOpen] = useState(storedPanelOpen);
  const [sectionDismissed, setSectionDismissed] = useState(false);
  const [lookupChecks, setLookupChecks] = useState(0);
  const [tab, setTab] = useState<PanelTab>("details");
  // From the viewer, which loads and saves them; null until it has.
  const [highlights, setHighlights] = useState<StoredHighlight[] | null>(null);
  const [focusHighlight, setFocusHighlight] = useState<{ id: string; request: number }>();
  // A passage selected in the paper, on its way into the paper's notes (T018).
  const [noteAppend, setNoteAppend] = useState<{ id: number; text: string } | null>(null);
  const appendCount = useRef(0);

  const loadPaper = useCallback(
    () =>
      getDocument(paperId)
        .then((next) => {
          setPaper(next);
          setFailure(null);
        })
        .catch((err) =>
          setFailure(
            err instanceof DocumentLoadError && err.status === 404 ? "missing" : "unreachable",
          ),
        ),
    [paperId],
  );

  const loadSurroundings = useCallback(() => {
    getLibrary()
      .then((library) => setCategories(library.categories))
      .catch(() => {});
    listProjects()
      .then(setProjects)
      .catch(() => {});
  }, []);

  const refresh = useCallback(() => {
    void loadPaper();
    loadSurroundings();
  }, [loadPaper, loadSurroundings]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Processing: the light status call until it's done, then the paper again.
  const processing = paper?.ingestion_status === "processing";
  useEffect(() => {
    if (!processing) return;
    const interval = setInterval(() => {
      getDocumentStatus(paperId)
        .then((status) => {
          if (status.ingestion_status !== "processing") void loadPaper();
        })
        .catch(() => {});
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [processing, paperId, loadPaper]);

  // Opening a paper whose details were never looked up starts a lookup.
  const lookupPending = paper?.lookup_pending ?? false;
  useEffect(() => {
    if (!lookupPending || lookupChecks >= LOOKUP_CHECKS) return;
    const timer = setTimeout(() => {
      setLookupChecks((n) => n + 1);
      void loadPaper();
    }, LOOKUP_CHECK_MS);
    return () => clearTimeout(timer);
  }, [lookupPending, lookupChecks, loadPaper]);

  function togglePanel(open: boolean) {
    setPanelOpen(open);
    // Only the choice made with the panel beside the paper is kept.
    if (!panelFitsBeside()) return;
    try {
      localStorage.setItem(PANEL_STORAGE_KEY, open ? "open" : "closed");
    } catch {
      /* remembered for this visit only */
    }
  }

  function addToNotes(text: string) {
    appendCount.current += 1;
    setNoteAppend({ id: appendCount.current, text });
    setTab("notes");
    // Not remembered: below xl it covers the paper until closed again.
    setPanelOpen(true);
  }

  function chooseHighlight(id: string) {
    setFocusHighlight((current) => ({ id, request: (current?.request ?? 0) + 1 }));
    // Below xl the panel covers the paper: step aside, without remembering it.
    if (!panelFitsBeside()) setPanelOpen(false);
  }

  async function retry() {
    try {
      await retryDocument(paperId);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not process this paper again.",
        "error",
      );
    }
    void loadPaper();
  }

  if (failure && !paper) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <div className="max-w-sm text-center text-sm">
          {failure === "missing" ? (
            <>
              <p className="text-foreground">This paper isn&rsquo;t in your library.</p>
              <p className="mt-1.5 text-muted-foreground">It may have been deleted.</p>
            </>
          ) : (
            <>
              <p className="text-destructive">Could not open this paper.</p>
              <button
                type="button"
                onClick={refresh}
                className="mt-3 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent"
              >
                Try again
              </button>
            </>
          )}
          <Link
            href="/library"
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent"
          >
            <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
            Back to the library
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-full min-h-0 flex-col gap-4 p-4">
      <header className="flex shrink-0 items-center gap-2">
        <Link
          href="/library"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
          Library
        </Link>
        <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
        <h1 className="min-w-0 flex-1 truncate pl-1 font-serif text-[0.9375rem] font-medium text-foreground">
          {paper?.title ?? ""}
        </h1>
        {paper && !panelOpen && (
          <button
            type="button"
            onClick={() => togglePanel(true)}
            aria-label="Show side panel"
            title="Show side panel"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PanelRightOpen className="h-4 w-4" />
          </button>
        )}
      </header>

      {/* Above both columns, so the panel never covers them on a narrow screen. */}
      {paper &&
        (paper.ingestion_status !== "ready" ||
          (requestedSection && !initialPage && !sectionDismissed)) && (
          <div className="flex shrink-0 flex-col gap-2">
            {paper?.ingestion_status === "processing" && (
              <p
                role="status"
                className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
              >
                <LoaderCircle
                  aria-hidden
                  className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin"
                />
                Processing this paper. You can read it now; search and projects&rsquo; Chat use it
                once it&rsquo;s ready.
              </p>
            )}
            {paper?.ingestion_status === "failed" && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-foreground"
              >
                <TriangleAlert aria-hidden className="h-3.5 w-3.5 shrink-0 text-destructive" />
                <span className="min-w-0 flex-1">
                  {paper.ingestion_error || "This paper couldn’t be processed."}
                </span>
                <button
                  type="button"
                  onClick={() => void retry()}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RotateCw aria-hidden className="h-3 w-3" />
                  Retry
                </button>
              </div>
            )}
            {paper && requestedSection && !initialPage && !sectionDismissed && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
              >
                <TextQuote aria-hidden className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  This passage is in{" "}
                  <span className="font-medium text-foreground">{requestedSection}</span>.
                </span>
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setSectionDismissed(true)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}

      <div
        className={`relative grid min-h-0 flex-1 gap-4 ${
          paper && panelOpen ? "xl:grid-cols-[minmax(0,1fr)_22rem]" : "grid-cols-1"
        }`}
      >
        <section
          aria-label="Paper"
          className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card p-2"
        >
          {!paper ? (
            <p className="p-4 text-sm text-muted-foreground">Opening paper…</p>
          ) : (
            paper.normalized_content_url && (
              <PdfViewer
                documentId={paper.id}
                initialPage={initialPage}
                fileUrl={getDocumentFileUrl(paper.id)}
                fileName={paper.title}
                askEnabled={false}
                onTextSelected={NOOP}
                notesFromSelection
                onAddToNotes={addToNotes}
                onRegionCaptured={NOOP}
                onHighlightsChange={setHighlights}
                focusHighlight={focusHighlight}
              />
            )
          )}
        </section>

        {paper && panelOpen && (
          // Below xl there's no room beside the paper: the panel covers its right side.
          <aside
            aria-label="About this paper"
            className="absolute inset-y-0 right-0 z-20 flex w-[min(22rem,100%)] min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-[0_12px_32px_-12px_rgb(0_0_0/0.45)] xl:static xl:w-auto xl:shadow-none"
          >
            <div className="flex shrink-0 items-center gap-1 border-b border-border px-2">
              <div
                role="tablist"
                aria-label="About this paper"
                className="flex min-w-0 flex-1 gap-1"
              >
                {PANEL_TABS.map((item) => {
                  const selected = tab === item.id;
                  const count =
                    item.id === "highlights" && highlights && highlights.length > 0
                      ? highlights.length
                      : null;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      id={`paper-tab-${item.id}`}
                      aria-controls={`paper-panel-${item.id}`}
                      onClick={() => setTab(item.id)}
                      className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                        selected
                          ? "border-primary text-foreground"
                          : "border-transparent text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.label}
                      {count !== null && (
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => togglePanel(false)}
                aria-label="Hide side panel"
                title="Hide side panel"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>
            <div
              role="tabpanel"
              id={`paper-panel-${tab}`}
              aria-labelledby={`paper-tab-${tab}`}
              className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4"
            >
              {tab === "details" ? (
                <PaperDetails
                  paper={paper}
                  categories={categories}
                  projects={projects}
                  onChanged={refresh}
                />
              ) : tab === "notes" ? (
                <PaperNotes
                  documentId={paper.id}
                  append={noteAppend}
                  onAppended={(id) =>
                    setNoteAppend((current) => (current?.id === id ? null : current))
                  }
                />
              ) : (
                <PaperHighlights highlights={highlights} onChoose={chooseHighlight} />
              )}
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
