"use client";

import { LoaderCircle, Plus, RotateCw, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { LibraryPaperMenu } from "@/components/library/LibraryPaperMenu";
import { UploadDialog } from "@/components/library/UploadDialog";
import { useToast } from "@/components/toast/ToastProvider";
import { LibraryPaper, LibraryRead, getLibrary, retryDocument } from "@/lib/api";
import {
  LIBRARY_SORTS,
  LibrarySort,
  authorsLine,
  searchPapers,
  shortDate,
  sortPapers,
} from "@/lib/library";

// While a paper is processing, the list checks again this often.
const POLL_INTERVAL_MS = 2000;
const SORT_STORAGE_KEY = "ic-research.library-sort";

function storedSort(): LibrarySort {
  try {
    const value = localStorage.getItem(SORT_STORAGE_KEY);
    if (LIBRARY_SORTS.some((sort) => sort.key === value)) return value as LibrarySort;
  } catch {
    /* storage unavailable: the default */
  }
  return "added";
}

function papersCount(n: number) {
  return `${n} paper${n === 1 ? "" : "s"}`;
}

/** The library (specs/014-paper-library, User Story 1): every paper the
 * researcher has added, in a project or not, searched and sorted here. */
export function LibraryView() {
  const { showToast } = useToast();
  const [library, setLibrary] = useState<LibraryRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // The select only renders once the list has loaded in the browser, so
  // reading storage here can't make the server's markup disagree.
  const [sort, setSort] = useState<LibrarySort>(storedSort);
  const [adding, setAdding] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    getLibrary()
      .then((result) => {
        setLibrary(result);
        setError(null);
      })
      .catch(() => setError("Could not load your library."));
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const processing =
    library?.papers.some((paper) => paper.ingestion_status === "processing") ?? false;
  useEffect(() => {
    if (!processing) return;
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [processing, refresh]);

  const shown = useMemo(
    () => (library ? sortPapers(searchPapers(library.papers, query), sort) : []),
    [library, query, sort],
  );

  function chooseSort(next: LibrarySort) {
    setSort(next);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      /* remembered for this visit only */
    }
  }

  function handleDeleted(paper: LibraryPaper) {
    setLibrary(
      (current) =>
        current && { ...current, papers: current.papers.filter((p) => p.id !== paper.id) },
    );
    showToast(`Deleted “${paper.title}”.`, "success");
    refresh();
  }

  async function handleRetry(paper: LibraryPaper) {
    try {
      await retryDocument(paper.id);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not process this paper again.",
        "error",
      );
    }
    refresh();
  }

  const total = library?.papers.length ?? 0;
  const searching = query.trim().length > 0;

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 pb-16">
        <header className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-border bg-background pb-4 pt-6">
          <div className="mr-auto flex min-w-0 items-baseline gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Library</h1>
            {library && total > 0 && (
              <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
                {searching ? `${shown.length} of ${papersCount(total)}` : papersCount(total)}
              </span>
            )}
          </div>
          {library && total > 0 && (
            <>
              <div className="order-3 flex w-full items-center gap-2 lg:order-2 lg:w-auto">
                <div className="relative min-w-0 flex-1">
                  <Search
                    aria-hidden
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <input
                    ref={searchRef}
                    type="search"
                    aria-label="Search the library"
                    placeholder="Title, author or venue"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setQuery("");
                    }}
                    className="h-8 w-full rounded-md border border-input bg-card pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none lg:w-64 [&::-webkit-search-cancel-button]:hidden"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="sr-only">Sort by</span>
                  <select
                    value={sort}
                    onChange={(event) => chooseSort(event.target.value as LibrarySort)}
                    className="h-8 rounded-md border border-input bg-card px-2 text-sm text-foreground focus:border-ring focus:outline-none"
                  >
                    {LIBRARY_SORTS.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="order-2 inline-flex h-8 lg:order-3 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <Plus aria-hidden className="h-3.5 w-3.5" />
                Add paper
              </button>
            </>
          )}
        </header>

        {!library ? (
          error ? (
            <div className="py-16 text-sm">
              <p className="text-destructive">{error}</p>
              <button
                type="button"
                onClick={refresh}
                className="mt-3 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent"
              >
                Try again
              </button>
            </div>
          ) : (
            <LibrarySkeleton />
          )
        ) : total === 0 ? (
          <EmptyLibrary onAdd={() => setAdding(true)} />
        ) : shown.length === 0 ? (
          <div className="py-16 text-sm text-muted-foreground">
            <p>
              No papers match <span className="text-foreground">&ldquo;{query.trim()}&rdquo;</span>.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent"
            >
              <X aria-hidden className="h-3.5 w-3.5" />
              Clear search
            </button>
          </div>
        ) : (
          <ul aria-label="Papers">
            {shown.map((paper) => (
              <PaperRow
                key={paper.id}
                paper={paper}
                sort={sort}
                onRetry={() => void handleRetry(paper)}
                onDeleted={() => handleDeleted(paper)}
              />
            ))}
          </ul>
        )}
      </div>

      {adding && (
        <UploadDialog library onClose={() => setAdding(false)} onAddedToLibrary={() => refresh()} />
      )}
    </main>
  );
}

function PaperRow({
  paper,
  sort,
  onRetry,
  onDeleted,
}: {
  paper: LibraryPaper;
  sort: LibrarySort;
  onRetry: () => void;
  onDeleted: () => void;
}) {
  const details = [
    authorsLine(paper.authors),
    paper.year ? String(paper.year) : "",
    paper.venue ?? "",
  ].filter(Boolean);
  if (details.length === 0 && paper.ingestion_status === "ready" && paper.page_count > 0) {
    details.push(`${paper.page_count} page${paper.page_count === 1 ? "" : "s"}`);
  }
  const opened = sort === "opened";
  const date = opened ? paper.last_opened_at : paper.created_at;

  return (
    <li
      data-testid="library-paper"
      className="group relative flex items-start gap-4 border-b border-border/70 px-3 py-3.5 transition-colors duration-150 [contain-intrinsic-size:auto_4.75rem] [content-visibility:auto] hover:bg-accent/50"
    >
      <Link
        href={`/library/${paper.id}`}
        className="min-w-0 flex-1 rounded-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background after:absolute after:inset-0 after:content-['']"
      >
        <span className="line-clamp-2 text-balance font-serif text-[0.9375rem] font-medium leading-snug text-foreground">
          {paper.title}
        </span>
        {details.length > 0 && (
          <span className="mt-1 block truncate text-[0.8125rem] text-muted-foreground">
            {details.join(" · ")}
          </span>
        )}
        {paper.ingestion_status === "failed" && (
          <span className="mt-1 block text-[0.8125rem] text-destructive">
            {paper.ingestion_error || "This paper couldn’t be processed."}
          </span>
        )}
      </Link>
      <div className="relative flex shrink-0 items-center gap-2 pt-0.5">
        {paper.ingestion_status === "processing" ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <LoaderCircle aria-hidden className="h-3.5 w-3.5 motion-safe:animate-spin" />
            Processing
          </span>
        ) : paper.ingestion_status === "failed" ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCw aria-hidden className="h-3 w-3" />
            Retry
          </button>
        ) : (
          <span
            className="min-w-[4.5rem] text-right text-xs tabular-nums text-muted-foreground"
            title={opened ? "Last opened" : "Added"}
          >
            {date ? shortDate(date) : opened ? "Not opened" : ""}
          </span>
        )}
        <LibraryPaperMenu paper={paper} onDeleted={onDeleted} />
      </div>
    </li>
  );
}

function LibrarySkeleton() {
  return (
    <ul aria-label="Loading your library" aria-busy="true">
      {[78, 62, 85, 55, 70].map((width, index) => (
        <li key={index} className="border-b border-border/70 px-3 py-4">
          <div
            className="h-3.5 rounded-sm bg-muted motion-safe:animate-pulse"
            style={{ width: `${width}%` }}
          />
          <div
            className="mt-2.5 h-2.5 rounded-sm bg-muted/70 motion-safe:animate-pulse"
            style={{ width: `${width - 30}%` }}
          />
        </li>
      ))}
    </ul>
  );
}

// Identifiers are set in mono, as they're typed; the size limit isn't one.
const WAYS_TO_ADD: { label: string; example: string; identifier: boolean }[] = [
  { label: "A PDF from your computer", example: "Up to 100 pages or 20 MB", identifier: false },
  { label: "An arXiv link or ID", example: "arxiv.org/abs/1706.03762", identifier: true },
  { label: "A DOI", example: "10.1038/nature14539", identifier: true },
  { label: "A link to a PDF", example: "https://…/paper.pdf", identifier: true },
];

function EmptyLibrary({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="max-w-xl py-14">
      <h2 className="text-balance font-serif text-2xl font-medium text-foreground">
        Every paper you read, in one place
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Papers you add here, or to any project, are kept in your library. Open them to read, and add
        them to whichever projects need them, without uploading twice.
      </p>
      <dl className="mt-7 divide-y divide-border/70 border-y border-border/70 text-sm">
        {WAYS_TO_ADD.map((way) => (
          <div key={way.label} className="flex items-baseline justify-between gap-6 py-2.5">
            <dt className="text-foreground">{way.label}</dt>
            <dd
              className={`truncate text-xs text-muted-foreground ${way.identifier ? "font-mono" : ""}`}
            >
              {way.example}
            </dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        onClick={onAdd}
        className="mt-7 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <Plus aria-hidden className="h-3.5 w-3.5" />
        Add your first paper
      </button>
    </section>
  );
}
