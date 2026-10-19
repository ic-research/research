# Tasks: Merged Adjacent Citations

- [x] T001 Spec, clarifications (numbered ranges, alphabetical order, combined pages), and plan. Checked first: how markers come to be adjacent (`attach_citations` inserts each at its passage's end, so two passages ending at the same place give `[1][2]`), spec 011's label plugin and export swapping, and that Playwright can unit-test a pure TypeScript module and read files under `apps/api`.

## The grouping function (FR-002, FR-003, FR-005)

- [ ] T002 Golden cases in `apps/api/tests/fixtures/citation_groups.json` and `group_citations()` in `app/articles/citation_style.py`. Cases: a lone marker in each style (today's label); two papers in author-year in written order and reversed; the same paper at two pages, at the same page twice, and at pages out of order; a removed source; letters (`2020a`/`2020b`); a paper missing from `order`; numbered `[1][2]`, `[1][2][3]`, `[1][2][3][5]`, out of order `[3][1][2]`, a duplicate number; segment targets for each. pytest runs the golden file and checks the segments join to the expected group text.
- [ ] T003 `groupCitations()` in `apps/web/lib/citationGroups.ts` and `tests/e2e/citation-groups.spec.ts`, which runs the same golden file with no browser.

## Exports (FR-006)

- [ ] T004 `export.py`: merge runs (adjacent markers and the whitespace between them) into one label in Markdown and Word, spaced as today, with the References order from the formatter. Tests in `test_export_citations.py`: both styles, a run separated by spaces, markers separated by a word stay apart, a run across two paragraphs stays apart, a lone marker unchanged, References unchanged.

## Editor (FR-001, FR-004, FR-005, FR-007)

- [ ] T005 `citationNode.ts`: the label plugin groups runs per textblock and decorates each citation with its segment (text and target) and each gap between grouped markers; the node view shows the text, sets its data attributes from the target, and hides an empty segment. `RichEditor` passes style, names and order (from `citation_display.entries`). CSS for `.citation-hidden` and `.citation-gap`.
- [ ] T006 Playwright, `tests/e2e/merged-citations.spec.ts` (API mocked): author-year runs read as one parenthesis in References order with combined pages; numbered runs read `[1, 2]` and `[1–3, 5]`; clicking each visible part of a reordered group opens that part's paper and page; typing between two citations splits the group and deleting the text between joins it; a citation inserted by hand next to another joins at once; switching style regroups; an edit still saves every marker in written order; print shows the merged text.

## Verification

- [ ] T007 Live: exports of an article with adjacent citations in both styles, on a throwaway database through the real app (no change to CAT-Q). Then the full backend, e2e and `tsc` suites.
