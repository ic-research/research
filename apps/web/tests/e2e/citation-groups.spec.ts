import { readFileSync } from "fs";
import path from "path";
import { expect, test } from "@playwright/test";

import type { CitationStyle } from "@/lib/api";
import { groupCitations, type GroupMarker, type Segment } from "@/lib/citationGroups";

// specs/012-merged-citations, T003: the editor's grouping runs the same golden
// cases as the exports' Python twin (apps/api/tests/unit/test_citation_groups.py),
// so the two read every group alike. Pure functions: no browser.

type WireMarker = { number: number; document_id: string; page: number };
interface GoldenCase {
  name: string;
  style: CitationStyle;
  names: Record<string, string>;
  order: Record<string, number>;
  markers: WireMarker[];
  segments: { text: string; target: WireMarker | null }[];
  reads: string;
}

const GOLDEN_PATH = path.join(__dirname, "../../../api/tests/fixtures/citation_groups.json");
const golden: GoldenCase[] = JSON.parse(readFileSync(GOLDEN_PATH, "utf8")).cases;

const fromWire = (m: WireMarker): GroupMarker => ({ number: m.number, documentId: m.document_id, page: m.page });
const toWire = (segment: Segment) => ({
  text: segment.text,
  target: segment.target && { number: segment.target.number, document_id: segment.target.documentId, page: segment.target.page },
});

test("there are enough golden cases to mean something", () => {
  expect(golden.length).toBeGreaterThanOrEqual(15);
  expect(new Set(golden.map((c) => c.style))).toEqual(new Set(["numbered", "author_year"]));
});

for (const golden_case of golden) {
  test(`golden: ${golden_case.name}`, () => {
    const segments = groupCitations(golden_case.markers.map(fromWire), golden_case.style, golden_case.names, golden_case.order);
    expect(segments.map(toWire)).toEqual(golden_case.segments);
    expect(segments.map((s) => s.text).join("")).toBe(golden_case.reads);
  });
}

test("a lone marker reads exactly as spec 011 labels it", () => {
  const names = { v: "Vaswani et al., 2017" };
  const expected = {
    numbered: { v: "[3]", gone: "[3]" },
    author_year: { v: "(Vaswani et al., 2017, p. 7)", gone: "(source removed, p. 7)" },
  } as const;
  for (const style of ["numbered", "author_year"] as const) {
    for (const documentId of ["v", "gone"] as const) {
      const marker = { number: 3, documentId, page: 7 };
      expect(groupCitations([marker], style, names, { v: 0 })).toEqual([
        { text: expected[style][documentId], target: marker },
      ]);
    }
  }
});
