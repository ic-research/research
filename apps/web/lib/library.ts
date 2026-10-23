import type { Author, LibraryCategory, LibraryPaper } from "@/lib/api";

/** The library's sorts (specs/014-paper-library, T010). The list is sorted,
 * searched and filtered in the browser (plan.md, decision 7). */
export type LibrarySort = "added" | "title" | "year" | "opened";

export const LIBRARY_SORTS: { key: LibrarySort; label: string }[] = [
  { key: "added", label: "Date added" },
  { key: "opened", label: "Last opened" },
  { key: "title", label: "Title" },
  { key: "year", label: "Year" },
];

function authorName(author: Author): string {
  return author.name || author.family || author.given || "";
}

/** "Vaswani", "Vaswani & Shazeer", or "Vaswani, Shazeer, Parmar et al." */
export function authorsLine(authors: Author[] | null): string {
  const names = (authors ?? []).map(authorName).filter(Boolean);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, 3).join(", ")}${names.length > 3 ? " et al." : ""}`;
}

/** Lower case, accents dropped: "Schrödinger" is found by "schrodinger". */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Papers whose title, authors or venue hold every word of the query. */
export function searchPapers(papers: LibraryPaper[], query: string): LibraryPaper[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return papers;
  return papers.filter((paper) => {
    const haystack = fold(
      [paper.title, ...(paper.authors ?? []).map(authorName), paper.venue ?? ""].join(" "),
    );
    return words.every((word) => haystack.includes(word));
  });
}

const byTitle = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function time(value: string | null): number {
  return value ? Date.parse(value) : 0;
}

/** Newest first for dates and years, A to Z for titles. Papers without a
 * year or never opened go last; ties fall back to the newest added. */
export function sortPapers(papers: LibraryPaper[], sort: LibrarySort): LibraryPaper[] {
  const added = (a: LibraryPaper, b: LibraryPaper) => time(b.created_at) - time(a.created_at);
  const compare: Record<LibrarySort, (a: LibraryPaper, b: LibraryPaper) => number> = {
    added,
    title: (a, b) => byTitle.compare(a.title, b.title) || added(a, b),
    year: (a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity) || added(a, b),
    opened: (a, b) => time(b.last_opened_at) - time(a.last_opened_at) || added(a, b),
  };
  return [...papers].sort(compare[sort]);
}

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const LONG_DATE = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "Oct 21" this year, "Oct 21, 2025" before. */
export function shortDate(value: string, now = new Date()): string {
  const date = new Date(value);
  return (date.getFullYear() === now.getFullYear() ? SHORT_DATE : LONG_DATE).format(date);
}

/** What the side column has chosen (T011): kept in the URL as
 * `?category=<id>` or `?category=unfiled`. */
export type LibrarySelection =
  { kind: "all" } | { kind: "unfiled" } | { kind: "category"; id: string };

export function selectionFromParam(
  value: string | null,
  categories: LibraryCategory[],
): LibrarySelection {
  if (value === "unfiled") return { kind: "unfiled" };
  if (value && categories.some((category) => category.id === value))
    return { kind: "category", id: value };
  return { kind: "all" };
}

export function selectionParam(selection: LibrarySelection): string | null {
  return selection.kind === "all" ? null : selection.kind === "unfiled" ? "unfiled" : selection.id;
}

/** A category's papers include its subcategories' (FR-008); Unfiled is the
 * papers in none. */
export function papersInSelection(
  papers: LibraryPaper[],
  selection: LibrarySelection,
  categories: LibraryCategory[],
): LibraryPaper[] {
  if (selection.kind === "all") return papers;
  if (selection.kind === "unfiled")
    return papers.filter((paper) => paper.category_ids.length === 0);
  const ids = new Set([
    selection.id,
    ...categories
      .filter((category) => category.parent_id === selection.id)
      .map((category) => category.id),
  ]);
  return papers.filter((paper) => paper.category_ids.some((id) => ids.has(id)));
}

/** "Ternary", or "Quantization › Ternary" with `withParent`. */
export function categoryName(
  category: LibraryCategory,
  categories: LibraryCategory[],
  withParent = false,
): string {
  const parent = withParent && categories.find((c) => c.id === category.parent_id);
  return parent ? `${parent.name} \u203a ${category.name}` : category.name;
}

/** Papers dragged from the list onto a category carry their ids as JSON. */
export const PAPERS_DRAG_TYPE = "application/x-ic-research-papers";
