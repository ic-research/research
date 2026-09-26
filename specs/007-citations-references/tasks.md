# Tasks: Citations & References

- [x] T001 Spec, clarification (citation style + grounding mechanism), and plan

## Provenance capture (FR-001, FR-002)

- [x] T002 `SourceExcerpt` model (`project_id`, `document_id`, `page`, `quoted_text`, `created_at`) + Alembic migration
- [x] T003 Backend: `POST /api/projects/{id}/notes/quote` — appends the formatted quote block to `Note.content` and inserts a `SourceExcerpt` row in one transaction; returns the updated `NoteRead`
- [x] T004 Frontend: thread `{document_id, page}` through `PdfViewer` → `SelectionMenu`'s `onAddToNotes` → `ResearchWorkspace` → a new `quoteIntoNotes()` API call, replacing the current plain-text `quoteToAppend` + client-side `patchNote` path for PDF-sourced quotes only (chat-answer quotes keep the old path — no page to record)
- [x] T005 Unit tests: quoting records an excerpt; typing a note by hand does not (FR-002)

## Citation attachment (FR-003, FR-004, FR-005, FR-010)

- [ ] T006 `article.references` JSONB column + Alembic migration
- [ ] T007 `app/articles/citations.py`: `attach_citations(html, excerpts) -> (html, references)`, reusing `find_plain_text_span`'s whitespace-tolerant matching; assigns citation numbers in first-appearance order, reuses a number for a repeated excerpt (FR-005), skips excerpts below a minimum length (spec's Edge Cases)
- [ ] T008 Wire `attach_citations` into the generate and revise-section route handlers (`articles.py`) after the writer graph returns, before saving
- [ ] T009 Unit tests: single citation, repeated-excerpt reuse, no spurious match on unrelated text, minimum-length cutoff, full regeneration reassigns numbers (FR-010)

## Editor rendering & references list (FR-006)

- [ ] T010 `citationNode.ts`: inline atomic TipTap Node rendering `<sup data-citation data-doc data-page>[N]</sup>`
- [ ] T011 References section rendered at the end of the article view, listing each citation number with source title + page

## Click-to-source (FR-007)

- [ ] T012 Clicking a citation switches Paper peek to the cited document (if different from the one currently peeked) and navigates to the cited page; Playwright test: click → correct document + page shown
- [ ] T013 Orphaned citation (source document removed): clicking shows a clear "source no longer available" message instead of a silent no-op

## Evaluator (FR-008)

- [ ] T014 `article_evaluator`: new finding category for sentences that read as factual claims but carry no citation marker, distinct from existing coverage-gap findings
- [ ] T015 Unit test: mixed cited/uncited draft produces exactly the uncited sentence as a finding

## Manual citation insert (FR-009) — P3, can ship after the above

- [ ] T016 Toolbar control: pick a project document + page, insert a citation node at the cursor, append to `references`
- [ ] T017 Playwright test: manual citation renders and links identically to a generated one

## End-to-end coverage

- [ ] T018 Playwright: quote a passage → generate → citation appears → click → correct page opens
- [ ] T019 Playwright: two excerpts from two different papers → two distinct citation numbers in one generated article
