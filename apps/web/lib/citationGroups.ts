import type { CitationStyle } from "@/lib/api";

/** One citation marker of a run, in document order. */
export interface GroupMarker {
  number: number;
  documentId: string;
  page: number;
}

/** What one marker of a run displays. `target` is the citation that text
 * stands for, which a click opens; null when the marker shows nothing (a
 * duplicate, or a number inside a range). */
export interface Segment {
  text: string;
  target: GroupMarker | null;
}

const REMOVED_NAME = "source removed";
// Three or more consecutive numbers read as a range: [1–3].
const MIN_RANGE = 3;

type Item = { connector: string; text: string; target: GroupMarker };

/**
 * How a run of adjacent citation markers reads (specs/012-merged-citations),
 * one segment per marker in document order: the k-th marker shows the k-th
 * citation of the group as sorted, so the text at each spot is a citation
 * its click opens (FR-005). `names` are the in-text names from
 * `citation_display`; `order` ranks papers as References does.
 *
 * The twin of `group_citations()` in apps/api/app/articles/citation_style.py,
 * which the exports use. Both must pass the same golden cases
 * (apps/api/tests/fixtures/citation_groups.json), so the editor and the
 * exports always read a group the same way.
 */
export function groupCitations(
  markers: GroupMarker[],
  style: CitationStyle,
  names: Record<string, string>,
  order: Record<string, number>,
): Segment[] {
  const items = style === "numbered" ? numberedItems(markers) : authorYearItems(markers, names, order);
  const [opening, closing] = style === "numbered" ? ["[", "]"] : ["(", ")"];
  const segments: Segment[] = items.map((item, index) => ({
    text: (index === 0 ? opening : item.connector) + item.text + (index === items.length - 1 ? closing : ""),
    target: item.target,
  }));
  while (segments.length < markers.length) segments.push({ text: "", target: null });
  return segments;
}

/** Case- and accent-insensitive, like Python's NFKD + casefold() in the
 * formatter's `_fold` (casefold also turns ß into ss). */
function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss");
}

/** References order; a paper not there yet after those that are, by name; a
 * removed one last. */
function paperKey(documentId: string, names: Record<string, string>, order: Record<string, number>) {
  if (!(documentId in names)) return [2, "", documentId] as const;
  if (documentId in order) return [0, order[documentId], documentId] as const;
  return [1, fold(names[documentId]), documentId] as const;
}

function compare(a: readonly (string | number)[], b: readonly (string | number)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return a.length - b.length;
}

function authorYearItems(
  markers: GroupMarker[],
  names: Record<string, string>,
  order: Record<string, number>,
): Item[] {
  const unique = new Map<string, GroupMarker>();
  for (const marker of markers) {
    const key = `${marker.documentId}\u0000${marker.page}`;
    if (!unique.has(key)) unique.set(key, marker);
  }
  const cited = [...unique.values()].sort((a, b) =>
    compare(
      [...paperKey(a.documentId, names, order), a.page],
      [...paperKey(b.documentId, names, order), b.page],
    ),
  );
  const pagesOf = new Map<string, number>();
  for (const marker of cited) pagesOf.set(marker.documentId, (pagesOf.get(marker.documentId) ?? 0) + 1);

  const items: Item[] = [];
  let previous: string | null = null;
  for (const marker of cited) {
    if (marker.documentId === previous) {
      items.push({ connector: ", ", text: String(marker.page), target: marker });
    } else {
      const name = names[marker.documentId] ?? REMOVED_NAME;
      const pages = (pagesOf.get(marker.documentId) ?? 0) > 1 ? "pp." : "p.";
      items.push({ connector: "; ", text: `${name}, ${pages} ${marker.page}`, target: marker });
    }
    previous = marker.documentId;
  }
  return items;
}

function numberedItems(markers: GroupMarker[]): Item[] {
  const firstByNumber = new Map<number, GroupMarker>();
  for (const marker of markers) if (!firstByNumber.has(marker.number)) firstByNumber.set(marker.number, marker);
  const numbers = [...firstByNumber.keys()].sort((a, b) => a - b);

  const runs: number[][] = [];
  for (const number of numbers) {
    const last = runs.at(-1);
    if (last && number === last[last.length - 1] + 1) last.push(number);
    else runs.push([number]);
  }

  const items: Item[] = [];
  for (const run of runs) {
    const ranged = run.length >= MIN_RANGE;
    const shown = ranged ? [run[0], run[run.length - 1]] : run;
    shown.forEach((number, position) => {
      items.push({
        connector: position > 0 && ranged ? "–" : ", ",
        text: String(number),
        target: firstByNumber.get(number)!,
      });
    });
  }
  return items;
}
