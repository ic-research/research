# Tasks: Citations & References

- [x] T001 Spec, clarification (citation style + grounding mechanism), and plan

## Provenance capture (FR-001, FR-002)

- [x] T002 `SourceExcerpt` model (`project_id`, `document_id`, `page`, `quoted_text`, `created_at`) + Alembic migration
- [x] T003 Backend: `POST /api/projects/{id}/notes/quote` — appends the formatted quote block to `Note.content` and inserts a `SourceExcerpt` row in one transaction; returns the updated `NoteRead`
- [x] T004 Frontend: thread `{document_id, page}` through `PdfViewer` → `SelectionMenu`'s `onAddToNotes` → `ResearchWorkspace` → a new `quoteIntoNotes()` API call, replacing the current plain-text `quoteToAppend` + client-side `patchNote` path for PDF-sourced quotes only (chat-answer quotes keep the old path — no page to record)
- [x] T005 Unit tests: quoting records an excerpt; typing a note by hand does not (FR-002)

## Citation attachment (FR-003, FR-004, FR-005, FR-010)

- [x] T006 `article.references` JSONB column + Alembic migration
- [x] T007 `app/articles/citations.py`: `attach_citations(html, excerpts) -> (html, references)`, reusing `find_plain_text_span`'s whitespace-tolerant matching; assigns citation numbers in first-appearance order, reuses a number for a repeated excerpt (FR-005), skips excerpts below a minimum length (spec's Edge Cases)
- [x] T008 Wire `attach_citations` into the generate route handler (`articles.py`), after the writer graph returns, before saving. Scope note: a "revise-section" route doesn't actually exist in this codebase (`article_writer/graph.py` has a `revise_section` graph, but spec 006's rich-editor rewrite never wired a route to it) — only `generate_article` produces new writer output today, so that's the only wiring point. Also had to add `sections_to_html()` (real HTML, not `sections_to_content()`'s markdown-ish text) since a raw citation marker embedded in markdown-ish content gets HTML-escaped by the frontend's client-side upconversion and shows as literal text instead of rendering.
- [x] T009 Unit + contract tests: single citation, no spurious match on unrelated text, minimum-length cutoff (all in test_citations.py, T007); plus integration-level: citation attached when a real excerpt is echoed, no citation when it isn't, and full regeneration reassigns numbers by the new draft's appearance order (FR-010) — all in test_articles_api.py. Verified live against the real API/LLM: quoted two PDF passages into notes, regenerated, got a real citation with the correct document/page, and confirmed `[1]` renders as an actual superscript in the browser (not escaped literal text).

## Editor rendering & references list (FR-006)

- [x] T010 `citationNode.ts`: inline atomic TipTap Node rendering `<span data-citation data-doc data-page>[N]</span>`, styled to look like a superscript. Real bug found and fixed along the way: the first version used a real `<sup>` tag, matching the plan — but the editor's already-registered Superscript mark has an unconditional `{ tag: 'sup' }` parse rule with no `getAttrs` rejection, so it claimed the tag regardless of this node's `priority`, and confirmed live to silently strip `data-doc`/`data-page` down to a bare `<sup>[1]</sup>` on load. Switched to `<span>` (unclaimed by any other registered extension, since `TextStyle`'s span rule rejects when there's no `style` attribute). Added a Playwright regression test that edits elsewhere in the doc, asserts the autosaved PATCH body still contains the full `data-citation`/`data-doc`/`data-page` attributes, then reloads and checks again — and verified live against the real running app (typed a real edit, confirmed via `psql` that the stored HTML kept the attributes, reloaded, still rendered correctly).
- [x] T011 References section rendered at the end of the article view (`ReferencesPanel.tsx`), listing each citation number with source title (resolved from `project.documents` by `document_id`) + page

## Click-to-source (FR-007)

- [x] T012 Clicking a citation switches Paper peek to the cited document (if different from the one currently peeked) and navigates to the cited page. `RichEditor`'s `handleClick` reads `data-doc`/`data-page` off the clicked `span.citation`; `WriteStudio` opens/switches Paper peek; `PdfViewer` gained an `initialPage` prop. Real bug found while verifying live: a one-shot jump at document load landed a page short (page 2 for a page-3 citation), because each page's height is only known once its canvas renders and the pages above the target keep growing after the jump. Fixed with a pending jump that re-scrolls after each page render until every page up to the target has laid out, cancelled the moment the researcher scrolls or clicks the paper themselves. Playwright test uses a new 5-page fixture (`tests/fixtures/multipage.pdf`) and asserts landing on page 4 — mutation-checked: with the re-scroll disabled it fails, landing on page 1.
- [x] T013 Orphaned citation (source document removed): `ArticleCanvas` checks the citation's document against the project's current `documents` before navigating, and shows "This citation's source is no longer in this project." instead of a silent no-op; Paper peek stays closed. Playwright test covers it.

## Evaluator (FR-008)

- [x] T014 `article_evaluator`: new finding category for sentences that read as factual claims but carry no citation marker, distinct from existing coverage-gap findings. Per Principle VI the model only *quotes* the draft's factual-claim sentences (`factual_claims`); whether each is cited is decided deterministically by `uncited_claims()` in `app/articles/citations.py` (locates the quote in the citation-stripped text, extends to sentence end, checks for a marker in that span). Paraphrased quotes that can't be located are dropped rather than guessed at. Stored as `evaluation_report.uncited_claims` (migration 0012) and shown in the Review tab as "Claims without a citation". Found while verifying live: the editor autosaves identical content on every page load, and each save bumped `updated_at`, so every evaluation showed as stale on the next visit — `PATCH /api/articles/{id}` now only bumps `updated_at` when title or content actually changed.
- [x] T015 Unit test: mixed cited/uncited draft produces exactly the uncited sentence as a finding. Plus edge cases in `test_citations.py` (mid-sentence marker, fragment of a cited sentence, quote including `[1]`, citation on the previous sentence not covering the next, paraphrase dropped), a contract test through `POST .../evaluate`, a graph test for the pass-through, a contract test for the no-op autosave, and a Playwright test for the Review-tab section.

## Manual citation insert (FR-009) — P3, can ship after the above

- [x] T016 Toolbar control: pick a project document + page, insert a citation node at the cursor, append to `references`. "Insert citation" in `ArticleToolbar` opens a paper + page picker (page capped at the paper's real page count). A citation to a paper + page already cited reuses that number; otherwise it takes the next one. References follow the editor: on save, `sync_references()` rebuilds `Article.references` from the markers in the content, so a manual marker becomes a manual reference (`source_excerpt_id: null`, empty snippet), an unchanged generated reference keeps its excerpt link, and deleting a marker drops its reference — previously a deleted citation lingered in the list.
- [x] T017 Playwright test: manual citation renders and links identically to a generated one. Three tests in `citations.spec.ts`: a hand-inserted citation renders as the same `span.citation`, is listed in References and opens Paper peek at its page; numbering reuses the same source's number and takes the next otherwise (mutation-checked: fails if reuse is removed); a page past the paper's end can't be inserted. Backend: 6 `sync_references` unit tests and a contract test through `PATCH /api/articles/{id}`.

## End-to-end coverage

- [ ] T018 Playwright: quote a passage → generate → citation appears → click → correct page opens
- [ ] T019 Playwright: two excerpts from two different papers → two distinct citation numbers in one generated article
