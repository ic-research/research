"use client";

import {
  CircleAlert,
  FileText,
  FolderOpen,
  LoaderCircle,
  NotebookPen,
  PenLine,
  Search,
  TextQuote,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { search, type SearchGroup, type SearchRead, type SearchResult, type SearchResultKind } from "@/lib/api";

const DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

const KIND: Record<SearchResultKind, { label: string; icon: LucideIcon }> = {
  project: { label: "Project", icon: FolderOpen },
  paper: { label: "Paper", icon: FileText },
  note: { label: "Notes", icon: NotebookPen },
  draft: { label: "Draft", icon: PenLine },
  passage: { label: "Passage", icon: TextQuote },
};

function normalize(text: string) {
  return text.trim().replace(/\s+/g, " ");
}

/** Where opening a result goes (specs/010-cross-project-search, FR-008).
 * Papers and passages open the paper's own screen in the library, outside
 * any project (specs/014-paper-library); the rest open their project, whose
 * workspace reads ?tab= (T008). */
export function resultHref(projectId: string | null, result: SearchResult): string {
  const project = `/projects/${projectId}`;
  switch (result.kind) {
    case "project":
      return project;
    case "paper":
      return `/library/${result.document_id}`;
    case "note":
      return `${project}?tab=notes`;
    case "draft":
      return `${project}/write`;
    case "passage": {
      const params = new URLSearchParams();
      if (result.page) params.set("page", String(result.page));
      else if (result.section) params.set("section", result.section);
      const query = params.toString();
      return `/library/${result.document_id}${query ? `?${query}` : ""}`;
    }
  }
}

/** The snippet with its highlight offsets as <mark>s: text only, no HTML
 * from the server. */
function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < at || end > text.length || start >= end) continue;
    if (start > at) parts.push(<span key={`t${at}`}>{text.slice(at, start)}</span>);
    parts.push(
      <mark key={`m${start}`} className="rounded-sm bg-primary/25 px-0.5 text-foreground">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(<span key={`t${at}`}>{text.slice(at)}</span>);
  return <>{parts}</>;
}

function ResultRow({ projectId, result, onOpen }: { projectId: string | null; result: SearchResult; onOpen: () => void }) {
  const { label, icon: Icon } = KIND[result.kind];
  const text = <Highlighted text={result.snippet} ranges={result.highlights} />;
  return (
    <li>
      <Link
        href={resultHref(projectId, result)}
        onClick={onOpen}
        data-kind={result.kind}
        className="flex gap-2.5 rounded-md px-2.5 py-2 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
      >
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
          {result.kind === "passage" ? (
            <>
              <span className="block truncate text-sm font-medium text-foreground">{result.title}</span>
              <span className="block text-xs text-muted-foreground">
                {[result.page ? `p. ${result.page}` : null, result.section].filter(Boolean).join(" · ")}
              </span>
              <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                {result.snippet}
              </span>
            </>
          ) : result.kind === "note" || result.kind === "draft" ? (
            <>
              {result.kind === "draft" && result.title && (
                <span className="block truncate text-sm font-medium text-foreground">{result.title}</span>
              )}
              <span className="line-clamp-2 text-xs leading-relaxed text-foreground/90">{text}</span>
              {result.match_count && result.match_count > 1 && (
                <span className="text-[11px] text-muted-foreground">{result.match_count} matches</span>
              )}
            </>
          ) : (
            <span className="block truncate text-sm text-foreground">{text}</span>
          )}
        </span>
      </Link>
    </li>
  );
}

function Group({ group, showPassages, onOpen }: { group: SearchGroup; showPassages: boolean; onOpen: () => void }) {
  const results = showPassages ? group.results : group.results.filter((r) => r.kind !== "passage");
  if (results.length === 0) return null;
  // The Library group (papers and passages) has no project.
  const title = group.project?.title ?? "Library";
  const home = group.project ? `/projects/${group.project.id}` : "/library";
  return (
    <section aria-label={title} className="py-1.5">
      <Link
        href={home}
        onClick={onOpen}
        className="block truncate px-2.5 pb-1 text-xs font-semibold text-foreground hover:underline"
      >
        {title}
      </Link>
      <ul>
        {results.map((result, index) => (
          <ResultRow
            key={`${result.kind}-${result.document_id ?? ""}-${index}`}
            projectId={group.project?.id ?? null}
            result={result}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {group.more_papers > 0 && (
        <Link
          href={home}
          onClick={onOpen}
          className="block px-2.5 pt-0.5 text-[11px] text-muted-foreground hover:text-foreground"
        >
          +{group.more_papers} more {group.more_papers === 1 ? "paper" : "papers"} in your library
        </Link>
      )}
    </section>
  );
}

/**
 * The navbar's search across every project (specs/010-cross-project-search).
 * Word matches appear as you type (debounced); Enter also searches passages
 * by meaning, which is a paid embedding call and so never runs per keystroke.
 * A newer search always wins: the previous request is aborted, and a
 * response that isn't the latest one is ignored.
 *
 * The panel is absolutely positioned (no portal): unlike the Popover's
 * trigger, the navbar has no overflow-hidden ancestor that would clip it.
 */
export function SearchBox() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchRead | null>(null);
  const [loading, setLoading] = useState<"words" | "meaning" | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const current = normalize(query);
  const searchable = current.length >= MIN_QUERY_LENGTH;
  const upToDate = result !== null && result.query === current;

  const cancelPending = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    abortRef.current?.abort();
    latestRef.current += 1; // any response still in flight is now stale
  }, []);

  const run = useCallback(
    (text: string, meaning: boolean) => {
      cancelPending();
      const id = latestRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(meaning ? "meaning" : "words");
      setFailed(false);
      search(text, meaning, controller.signal)
        .then((next) => {
          if (id === latestRef.current) setResult(next);
        })
        .catch((error: unknown) => {
          if (id === latestRef.current && (error as Error)?.name !== "AbortError") setFailed(true);
        })
        .finally(() => {
          if (id === latestRef.current) setLoading(null);
        });
    },
    [cancelPending],
  );

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  useEffect(() => cancelPending, [cancelPending]);

  function onChange(value: string) {
    setQuery(value);
    setOpen(true);
    const text = normalize(value);
    if (text.length < MIN_QUERY_LENGTH) {
      cancelPending();
      setResult(null);
      setLoading(null);
      setFailed(false);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => run(text, false), DEBOUNCE_MS);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && searchable) {
      event.preventDefault();
      setOpen(true);
      run(current, true);
    } else if (event.key === "Escape") {
      // A native search input clears itself on Escape; keep the query so
      // focusing the box again brings the results back (× clears it).
      event.preventDefault();
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  function close() {
    setOpen(false);
  }

  function clear() {
    onChange("");
    inputRef.current?.focus();
  }

  // Passages belong to the query Enter was pressed on: once the text
  // changes, only word matches are shown until the next Enter.
  const showPassages = upToDate && result.meaning.ran;
  const groups = (result?.groups ?? []).filter(
    (group) => showPassages || group.results.some((r) => r.kind !== "passage"),
  );
  const anyPassage = showPassages && groups.some((g) => g.results.some((r) => r.kind === "passage"));
  const meaningError = upToDate ? result.meaning.error : null;

  return (
    <div ref={rootRef} className="relative ml-auto w-80 max-w-[50vw]">
      <label htmlFor="global-search" className="sr-only">
        Search everything
      </label>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        ref={inputRef}
        id="global-search"
        type="search"
        autoComplete="off"
        value={query}
        placeholder="Search projects, papers, notes…"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => {
          if (!query) return;
          setOpen(true);
          // Self-healing: if no results for this exact query are in hand
          // (a request was cancelled, e.g. by a remount), search again.
          if (searchable && !upToDate && loading === null) run(current, false);
        }}
        className="h-8 w-full rounded-md border border-input bg-muted/40 pl-8 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={clear}
          className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {open && current.length > 0 && (
        <div
          role="region"
          aria-label="Search results"
          className="absolute right-0 top-full z-50 mt-2 max-h-[70vh] w-[30rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-border bg-card p-1.5 shadow-lg"
        >
          {!searchable ? (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">Type at least {MIN_QUERY_LENGTH} characters.</p>
          ) : failed ? (
            <p className="px-2.5 py-2 text-xs text-destructive">Search isn&apos;t available right now. Try again.</p>
          ) : (
            <>
              {groups.map((group) => (
                <Group key={group.project?.id ?? "library"} group={group} showPassages={showPassages} onOpen={close} />
              ))}
              {upToDate && groups.length === 0 && loading === null && (
                <p className="px-2.5 py-2 text-xs text-muted-foreground">
                  No matches for &ldquo;{current}&rdquo;{result.meaning.ran ? "." : " in titles, notes or drafts."}
                </p>
              )}
              <div aria-live="polite" className="border-t border-border/60 px-2.5 pb-1 pt-2 text-[11px] text-muted-foreground">
                {loading === "meaning" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
                    Searching passages…
                  </span>
                ) : meaningError ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CircleAlert className="h-3 w-3 shrink-0" aria-hidden />
                    {meaningError.message}
                  </span>
                ) : showPassages ? (
                  anyPassage ? (
                    "Passages are ranked by closeness in meaning."
                  ) : (
                    "No passages close in meaning."
                  )
                ) : (
                  <>
                    Press <kbd className="rounded border border-border px-1 font-sans">Enter</kbd> to also search
                    passages by meaning.
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
