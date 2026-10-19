# Implementation Plan: Merged Adjacent Citations

**Branch**: `012-merged-citations` | **Date**: 2026-10-19 | **Spec**: [spec.md](./spec.md)

## Summary

Grouping is a small pure function: given the markers of one run of adjacent citations (number, paper, page) in document order, the style, the in-text names and the References order, it returns what each marker displays and which citation that text stands for. The editor needs it live as the researcher types (FR-007); the Markdown and Word exports need it on the server. So the function is written twice, in TypeScript (`lib/citationGroups.ts`) and in Python (`app/articles/citation_style.py`), and **both run the same golden cases file**, so they can't drift apart. Nothing is stored: the editor groups through the decoration plugin spec 011 added, and the exports group while converting. The saved article keeps one marker per citation (FR-004).

## Technical Context

**Language/Version**: Python 3.12 FastAPI; TypeScript on Next.js 16 + React 19, TipTap 2
**Primary Dependencies**: None new.
**Storage**: None. Groups are computed for display and export only.
**Testing**: One golden file, `apps/api/tests/fixtures/citation_groups.json` (input markers, style, names, order → expected segments), run by pytest and by a Playwright test that imports the TypeScript function with no browser (checked: Playwright resolves `@/` and reads files under `apps/api`). Rule tests in pytest for the export, and Playwright for the editor (grouping, clicks, live regrouping).

## The grouping function

`group_citations(markers, style, names, order) → segments`, one segment per marker, in document order:

- **Input**: `markers` are the run's citations in document order as `(number, document_id, page)`. `names` comes from `citation_display` (spec 011). `order` maps `document_id → rank` in References order. A paper missing from `order` (just cited, not yet saved) sorts after the ranked ones by its folded name; a paper missing from `names` (removed) sorts last.
- **Items**: the run's citations sorted and de-duplicated.
  - Author-year: by paper rank, then page. The same paper's pages become one item each, sharing the paper's name: `Vaswani et al., 2017, pp. 3` then `9`. A single page reads `p. 3`. A removed paper reads `source removed, p. N`.
  - Numbered: unique numbers ascending. A run of three or more consecutive numbers keeps only its first and last as items, joined by `–`, and the numbers between become hidden.
- **Segments**: the k-th marker in document order displays the k-th item. Its text is the opening `(`/`[` (first item only), the connector before it (`; ` between papers, `, ` between pages of one paper or between numbers, `–` inside a range), the item, and the closing `)`/`]` (last item only). Each segment carries its item's target `(number, document_id, page)`. Markers beyond the number of items (duplicates, numbers hidden in a range) display nothing and have no target.
- A run of one marker gives today's label exactly (spec 011's `citation_label`).

**Why the k-th marker shows the k-th item**: the text a researcher sees at a position is a citation they can click. The node at that spot carries that citation's paper and page as its click target, whatever marker the document holds there (FR-005, "what you click is what you see"). The saved marker is untouched.

## Design Decisions

1. **Runs**: consecutive citation markers in one paragraph with nothing, or only whitespace text, between them. In the editor: the children of each textblock. In exports: the HTML parser's sequence of citation spans and whitespace-only data within one block.
2. **Editor**: spec 011's `citationLabels` plugin already walks the document on every change to decorate each citation. It now walks textblock by textblock, collects runs, calls `groupCitations`, and puts each segment (its text and target) in the node decoration's spec. The node view shows the text and sets its `data-doc`/`data-page`/`data-citation` from the segment's target, so the existing click handler opens what's shown. A segment with no text gets a `citation-hidden` class (`display: none`). Whitespace text *between* grouped markers gets an inline decoration with class `citation-gap` (`display: none`), since connectors carry their own spaces. Because the plugin rebuilds on every document change, typing between two citations splits the group and inserting one next to another joins it at once (FR-007). `getHTML()`, copy and paste are untouched (FR-004).
3. **Order in the editor**: from `citation_display.entries` (author-year entries are in References order; numbered entries are by number, and numbered style sorts by number anyway). `RichEditor` passes the style, the names and the order to `setCitationLabels`, which now takes a grouping function instead of a per-marker label.
4. **Exports**: `_Citations` in `app/articles/export.py` buffers a run (it already swaps each marker's text): on the first marker it collects consecutive markers and whitespace until anything else appears, then writes the run's merged text once, spaced as today (`_spaced`). Whitespace inside a run is dropped. Ranks come from the formatter's own References order (`_ordered`).
5. **Print**: the editor's DOM is what prints, so print matches by construction. The `citation-hidden` and `citation-gap` rules apply in print too.

## Constitution Check

- **II. Human Stays the Editor of Record**: display only; the article and its markers are exactly what the researcher wrote.
- **VI. Test the Contract, Not the Model**: deterministic grouping; one golden file run by both implementations is the contract between them.
- **VII. Simplicity and YAGNI**: no stored groups and no server round trip for display; two ~80-line pure functions; no prefixes, no page ranges, no hover lists.

## Project Structure

```
apps/api/
  app/articles/citation_style.py          # group_citations()
  app/articles/export.py                  # runs merged in Markdown/Word
  tests/fixtures/citation_groups.json     # golden cases, shared with the web tests
  tests/unit/test_citation_groups.py      # golden cases + rules
  tests/unit/test_export_citations.py     # merged runs in exports
apps/web/
  lib/citationGroups.ts                   # groupCitations()
  components/article/citationNode.ts      # runs → segments in the decoration plugin; node view targets
  components/article/RichEditor.tsx       # passes style, names, order
  app/globals.css                         # .citation-hidden, .citation-gap
  tests/e2e/citation-groups.spec.ts       # golden cases (no browser)
  tests/e2e/merged-citations.spec.ts      # editor behaviour
```

## Complexity Tracking

- **Two implementations of one function.** The editor must regroup as the researcher types (FR-007), which rules out server-only grouping, and the exports are produced on the server. Keeping both small and pure, with one golden file that both suites must pass, makes divergence a failing test rather than a silent difference.

## Risks

- **Rendering order vs document order.** A node shows another marker's citation when order differs. This is intended (FR-005), and every click target follows the text. The risk is a click handler reading the node's *own* attributes; the node view sets the DOM attributes the handler reads, and a test clicks each part of a reordered group.
- **Caret and selection over hidden nodes and gaps.** Hidden nodes and gaps are still in the document, so arrow keys pass over them invisibly. This is acceptable for atoms; a test checks that typing between two citations still works and splits the group.
