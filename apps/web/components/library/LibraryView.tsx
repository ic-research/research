"use client";

import {
  ChevronDown,
  FolderInput,
  FolderPlus,
  LoaderCircle,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";

import { AddToProjectList } from "@/components/library/AddToProjectList";
import { ImportStrip } from "@/components/imports/ImportStrip";
import { CategoryNav } from "@/components/library/CategoryNav";
import { LibraryPaperMenu } from "@/components/library/LibraryPaperMenu";
import { UploadDialog } from "@/components/library/UploadDialog";
import { useToast } from "@/components/toast/ToastProvider";
import { Popover } from "@/components/ui/Popover";
import {
  LibraryCategory,
  LibraryPaper,
  LibraryRead,
  ProjectSummary,
  addPapersToCategory,
  addPapersToProject,
  getLibrary,
  retryDocument,
} from "@/lib/api";
import {
  LIBRARY_SORTS,
  LibrarySelection,
  LibrarySort,
  PAPERS_DRAG_TYPE,
  authorsLine,
  categoryName,
  papersInSelection,
  searchPapers,
  selectionFromParam,
  selectionParam,
  shortDate,
  sortPapers,
} from "@/lib/library";

// While a paper is processing, the list checks again this often.
const POLL_INTERVAL_MS = 2000;
const SORT_STORAGE_KEY = "ic-research.library-sort";
// Category chips on a row before "+N".
const CHIPS_SHOWN = 3;
// Rows rendered at first, and added each time the list's end comes near
// (SC-005: 2,000 papers open and filter as fast as 20).
const ROWS_AT_A_TIME = 100;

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

/** The library (specs/014-paper-library, User Stories 1 and 3): every paper
 * the researcher has added, in a project or not, searched, sorted, and
 * filed into categories from the side column. */
export function LibraryView() {
  const { showToast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [library, setLibrary] = useState<LibraryRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // The select only renders once the list has loaded in the browser, so
  // reading storage here can't make the server's markup disagree.
  const [sort, setSort] = useState<LibrarySort>(storedSort);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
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

  const categories = useMemo(() => library?.categories ?? [], [library]);
  const categoryParam = searchParams.get("category");
  const selection = useMemo(
    () => selectionFromParam(categoryParam, categories),
    [categoryParam, categories],
  );
  const inSelection = useMemo(
    () => (library ? papersInSelection(library.papers, selection, categories) : []),
    [library, selection, categories],
  );
  // Typing stays responsive while the list catches up.
  const deferredQuery = useDeferredValue(query);
  const shown = useMemo(
    () => sortPapers(searchPapers(inSelection, deferredQuery), sort),
    [inSelection, deferredQuery, sort],
  );
  // A new search, sort or category starts from the top again; adjusted during
  // render, per React's "storing information from previous renders".
  const listKey = `${deferredQuery}\u0000${sort}\u0000${categoryParam ?? ""}`;
  const [rowLimit, setRowLimit] = useState(ROWS_AT_A_TIME);
  const [limitKey, setLimitKey] = useState(listKey);
  if (limitKey !== listKey) {
    setLimitKey(listKey);
    setRowLimit(ROWS_AT_A_TIME);
  }
  const visible = shown.length > rowLimit ? shown.slice(0, rowLimit) : shown;
  // Selected papers that still exist; a deleted one drops out.
  const selectedIds = useMemo(
    () => (library ? library.papers.filter((p) => selected.has(p.id)).map((p) => p.id) : []),
    [library, selected],
  );

  function choose(next: LibrarySelection) {
    const params = new URLSearchParams(searchParams.toString());
    const value = selectionParam(next);
    if (value) params.set("category", value);
    else params.delete("category");
    const search = params.toString();
    router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
  }

  function chooseSort(next: LibrarySort) {
    setSort(next);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      /* remembered for this visit only */
    }
  }

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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

  async function fileInto(category: LibraryCategory, documentIds: string[]) {
    try {
      await addPapersToCategory(category.id, documentIds);
      const what = documentIds.length === 1 ? "1 paper" : `${documentIds.length} papers`;
      showToast(`Added ${what} to “${category.name}”.`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add these papers.", "error");
    }
    refresh();
  }

  async function addToProject(project: ProjectSummary, documentIds: string[]) {
    try {
      await addPapersToProject(project.id, documentIds);
      const what = documentIds.length === 1 ? "1 paper" : `${documentIds.length} papers`;
      showToast(`Added ${what} to “${project.title}”.`, "success");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not add these papers to the project.",
        "error",
      );
    }
    refresh();
  }

  function startDrag(event: DragEvent, paper: LibraryPaper) {
    // Dragging a selected paper carries the whole selection.
    const ids = selected.has(paper.id) && selectedIds.length > 0 ? selectedIds : [paper.id];
    const label = ids.length === 1 ? paper.title : papersCount(ids.length);
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(PAPERS_DRAG_TYPE, JSON.stringify(ids));
    event.dataTransfer.setData("text/plain", label);
    const ghost = document.createElement("div");
    ghost.textContent = label;
    ghost.className = "library-drag-ghost";
    document.body.appendChild(ghost);
    event.dataTransfer.setDragImage(ghost, 14, 14);
    window.setTimeout(() => ghost.remove(), 0);
  }

  const total = library?.papers.length ?? 0;
  const populated = library !== null && total > 0;
  const searching = query.trim().length > 0;
  const current =
    selection.kind === "category" ? categories.find((c) => c.id === selection.id) : undefined;
  const parent = current?.parent_id
    ? categories.find((c) => c.id === current.parent_id)
    : undefined;
  const title = selection.kind === "unfiled" ? "Unfiled" : current ? current.name : "Library";

  const nav = (draggable: boolean) =>
    library && (
      <CategoryNav
        categories={categories}
        total={total}
        unfiled={library.unfiled}
        selection={selection}
        onSelect={choose}
        onChanged={refresh}
        onDropPapers={draggable ? (category, ids) => void fileInto(category, ids) : undefined}
      />
    );

  return (
    <main className="h-full overflow-y-auto">
      <div
        className={`mx-auto px-6 pb-16 ${
          populated ? "grid max-w-6xl gap-10 xl:grid-cols-[13.5rem_minmax(0,1fr)]" : "max-w-5xl"
        }`}
      >
        {populated && (
          <aside className="sticky top-0 hidden max-h-[calc(100dvh-3.5rem)] self-start overflow-y-auto pb-6 pt-[4.75rem] xl:block">
            {nav(true)}
          </aside>
        )}

        <div className="min-w-0">
          <header className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-border bg-background pb-4 pt-6">
            <div className="mr-auto flex min-w-0 items-baseline gap-2.5">
              <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight text-foreground">
                {parent && (
                  <span className="font-normal text-muted-foreground">{parent.name} › </span>
                )}
                {title}
              </h1>
              {populated && (
                <span
                  className="shrink-0 text-sm tabular-nums text-muted-foreground"
                  aria-live="polite"
                >
                  {searching
                    ? `${shown.length} of ${papersCount(inSelection.length)}`
                    : papersCount(inSelection.length)}
                </span>
              )}
            </div>
            {populated && (
              <>
                {selectedIds.length > 0 ? (
                  <SelectionBar
                    count={selectedIds.length}
                    categories={categories}
                    papersProjectIds={library.papers
                      .filter((paper) => selected.has(paper.id))
                      .map((paper) => paper.project_ids)}
                    onFile={(category) => void fileInto(category, selectedIds)}
                    onAddToProject={(project) => void addToProject(project, selectedIds)}
                    onClear={() => setSelected(new Set())}
                  />
                ) : (
                  <div className="order-3 flex w-full items-center gap-2 xl:order-2 xl:w-auto">
                    <NarrowCategoryPicker title={title === "Library" ? "All papers" : title}>
                      {nav(false)}
                    </NarrowCategoryPicker>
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
                        className="h-8 w-full rounded-md border border-input bg-card pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none xl:w-64 [&::-webkit-search-cancel-button]:hidden"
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
                )}
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="order-2 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background xl:order-3"
                >
                  <Plus aria-hidden className="h-3.5 w-3.5" />
                  Add paper
                </button>
              </>
            )}
          </header>

          <ImportStrip onProgress={refresh} />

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
            <EmptyView
              query={searching ? query.trim() : null}
              selection={selection}
              categoryLabel={current ? current.name : null}
              onClearSearch={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              onShowAll={() => choose({ kind: "all" })}
            />
          ) : (
            <ul aria-label="Papers">
              {visible.map((paper) => (
                <PaperRow
                  key={paper.id}
                  paper={paper}
                  sort={sort}
                  categories={categories}
                  checked={selected.has(paper.id)}
                  selecting={selectedIds.length > 0}
                  onToggle={() => toggleSelected(paper.id)}
                  onDragStart={(event) => startDrag(event, paper)}
                  onRetry={() => void handleRetry(paper)}
                  onCategoriesChanged={refresh}
                  onDeleted={() => handleDeleted(paper)}
                />
              ))}
              {visible.length < shown.length && (
                <MoreRows onNear={() => setRowLimit((limit) => limit + ROWS_AT_A_TIME)} />
              )}
            </ul>
          )}
        </div>
      </div>

      {adding && (
        <UploadDialog library onClose={() => setAdding(false)} onAddedToLibrary={() => refresh()} />
      )}
    </main>
  );
}

/** Marks the end of the rows rendered so far; more come as it nears view. */
function MoreRows({ onNear }: { onNear: () => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onNear();
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [onNear]);
  return (
    <li ref={ref} aria-hidden className="py-6 text-center text-xs text-muted-foreground">
      Loading more papers…
    </li>
  );
}

/** Below `xl` there's no room for the side column, so the same column opens
 * from a button in the header. There's no dragging there: Categories… and
 * Add to category still file papers. Choosing a category closes it. */
function NarrowCategoryPicker({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="xl:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Category: ${title}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-8 max-w-[10rem] items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate">{title}</span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={buttonRef}
        label="Choose a category"
        width={260}
        align="start"
      >
        <div
          className="p-1"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("[data-selects]")) setOpen(false);
          }}
        >
          {children}
        </div>
      </Popover>
    </div>
  );
}

/** While papers are selected, the header files them: the keyboard's way to
 * do what dragging onto a category does. */
function SelectionBar({
  count,
  categories,
  papersProjectIds,
  onFile,
  onAddToProject,
  onClear,
}: {
  count: number;
  categories: LibraryCategory[];
  /** The selected papers' projects. */
  papersProjectIds: string[][];
  onFile: (category: LibraryCategory) => void;
  onAddToProject: (project: ProjectSummary) => void;
  onClear: () => void;
}) {
  const [opened, setOpened] = useState<"category" | "project" | null>(null);
  const open = opened === "category";
  const setOpen = (value: boolean | ((current: boolean) => boolean)) =>
    setOpened((current) => {
      const next = typeof value === "function" ? value(current === "category") : value;
      return next ? "category" : null;
    });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const projectButtonRef = useRef<HTMLButtonElement>(null);
  return (
    <div
      role="toolbar"
      aria-label="Selected papers"
      className="order-3 flex w-full items-center gap-2 xl:order-2 xl:w-auto"
    >
      <span className="mr-1 text-sm tabular-nums text-foreground">{count} selected</span>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={categories.length === 0}
        title={categories.length === 0 ? "Create a category first" : undefined}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <FolderInput aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
        Add to category
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      <button
        ref={projectButtonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={opened === "project"}
        onClick={() => setOpened((current) => (current === "project" ? null : "project"))}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FolderPlus aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
        Add to project
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      <Popover
        open={opened === "project"}
        onClose={() => setOpened(null)}
        anchorRef={projectButtonRef}
        label="Add to project"
        width={248}
        align="start"
      >
        <AddToProjectList
          papersProjectIds={papersProjectIds}
          onChoose={(project) => {
            setOpened(null);
            onAddToProject(project);
          }}
        />
      </Popover>
      <button
        type="button"
        onClick={onClear}
        className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X aria-hidden className="h-3.5 w-3.5" />
        Clear selection
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={buttonRef}
        label="Add to category"
        width={232}
        align="start"
      >
        <div role="menu">
          {categories.map((category, index) => (
            <button
              key={category.id}
              type="button"
              role="menuitem"
              autoFocus={index === 0}
              onClick={() => {
                setOpen(false);
                onFile(category);
              }}
              className={`flex w-full items-center rounded-[5px] py-1.5 pr-2.5 text-left text-sm text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none ${
                category.parent_id ? "pl-7" : "pl-2.5"
              }`}
            >
              <span className="truncate">{category.name}</span>
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

function PaperRow({
  paper,
  sort,
  categories,
  checked,
  selecting,
  onToggle,
  onDragStart,
  onRetry,
  onCategoriesChanged,
  onDeleted,
}: {
  paper: LibraryPaper;
  sort: LibrarySort;
  categories: LibraryCategory[];
  checked: boolean;
  /** Some paper is selected, so every checkbox shows. */
  selecting: boolean;
  onToggle: () => void;
  onDragStart: (event: DragEvent) => void;
  onRetry: () => void;
  onCategoriesChanged: () => void;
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
  // In the tree's order, as the side column lists them.
  const filed = categories.filter((category) => paper.category_ids.includes(category.id));

  return (
    <li
      data-testid="library-paper"
      draggable
      onDragStart={onDragStart}
      className={`group relative flex items-start gap-3 border-b border-border/70 py-3.5 pl-2 pr-3 transition-colors duration-150 [contain-intrinsic-size:auto_4.75rem] [content-visibility:auto] ${
        checked ? "bg-primary/[0.07]" : "hover:bg-accent/50"
      }`}
    >
      <span className="relative z-[1] flex h-5 w-5 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          aria-label={`Select ${paper.title}`}
          className={`h-3.5 w-3.5 cursor-pointer accent-[rgb(var(--primary))] transition-opacity focus-visible:opacity-100 ${
            checked || selecting
              ? "opacity-100"
              : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100"
          }`}
        />
      </span>
      <Link
        href={`/library/${paper.id}`}
        draggable={false}
        className="min-w-0 flex-1 rounded-[3px] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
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
        {filed.length > 0 && (
          <span className="mt-2 flex flex-wrap gap-1" data-testid="paper-categories">
            {filed.slice(0, CHIPS_SHOWN).map((category) => (
              <span
                key={category.id}
                title={categoryName(category, categories, true)}
                className="max-w-[12rem] truncate rounded-[4px] bg-muted px-1.5 py-px text-[0.6875rem] leading-[1.125rem] text-muted-foreground"
              >
                {category.name}
              </span>
            ))}
            {filed.length > CHIPS_SHOWN && (
              <span
                title={filed
                  .slice(CHIPS_SHOWN)
                  .map((category) => categoryName(category, categories, true))
                  .join(", ")}
                className="px-1 text-[0.6875rem] leading-[1.125rem] text-muted-foreground"
              >
                +{filed.length - CHIPS_SHOWN}
              </span>
            )}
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
        <LibraryPaperMenu
          paper={paper}
          categories={categories}
          onCategoriesChanged={onCategoriesChanged}
          onProjectsChanged={onCategoriesChanged}
          onDeleted={onDeleted}
        />
      </div>
    </li>
  );
}

/** Nothing to list: a search with no match, an empty category (which says
 * how to fill it, per the spec's edge cases), or every paper filed. */
function EmptyView({
  query,
  selection,
  categoryLabel,
  onClearSearch,
  onShowAll,
}: {
  query: string | null;
  selection: LibrarySelection;
  categoryLabel: string | null;
  onClearSearch: () => void;
  onShowAll: () => void;
}) {
  const button =
    "mt-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if (query) {
    const where = categoryLabel
      ? ` in “${categoryLabel}”`
      : selection.kind === "unfiled"
        ? " in Unfiled"
        : "";
    return (
      <div className="py-16 text-sm text-muted-foreground">
        <p>
          No papers{where} match <span className="text-foreground">&ldquo;{query}&rdquo;</span>.
        </p>
        <button type="button" onClick={onClearSearch} className={button}>
          <X aria-hidden className="h-3.5 w-3.5" />
          Clear search
        </button>
      </div>
    );
  }
  if (selection.kind === "unfiled") {
    return (
      <div className="py-16 text-sm text-muted-foreground">
        <p className="text-foreground">Every paper is in a category.</p>
        <button type="button" onClick={onShowAll} className={button}>
          Show all papers
        </button>
      </div>
    );
  }
  return (
    <div className="max-w-md py-16 text-sm leading-relaxed text-muted-foreground">
      <p className="text-foreground">No papers in “{categoryLabel}” yet.</p>
      <p className="mt-1.5">
        Drag papers onto it in the side column, or choose Categories… in a paper&rsquo;s ⋯ menu.
      </p>
      <button type="button" onClick={onShowAll} className={button}>
        Show all papers
      </button>
    </div>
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
      <p className="mt-6 border-t border-border/70 pt-5 text-sm leading-relaxed text-muted-foreground">
        Coming from Zotero or Mendeley?{" "}
        <Link
          href="/library/import"
          className="rounded-[3px] text-foreground underline underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Import your library
        </Link>{" "}
        with its folders, notes and PDFs.
      </p>
    </section>
  );
}
