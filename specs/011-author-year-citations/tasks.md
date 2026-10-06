# Tasks: Author-Year Citations

- [x] T001 Spec, clarifications (hand entry for uploads, page in text, per-article style, export references), and plan. Surveyed first: the citation marker and `sync_references`, the References panel, the export converters (no reference list today), the Rename dialog and `PATCH /api/documents/{id}`, and live arXiv/CrossRef responses for authors and dates (see plan.md).

## Data (FR-005)

- [x] T002 Alembic `0015`: `document.authors` (JSONB, nullable), `document.year` (integer, nullable), `article.citation_style` (string, not null, default `numbered`); model fields; `DocumentSummary.authors`/`year` and `ArticleRead.citation_style`. Tests: defaults for an existing article and an uploaded paper; upgrade/downgrade against a throwaway Postgres database before the real one. An `Author` schema (a person by `family` + optional `given`, or an organization by `name`, never both) is shared by the response now and the details PATCH later (T008). 13 tests in `test_citation_details_fields.py`: an uploaded paper lists `authors: null` (unknown, not `[]`), stored authors come back in order with an organization, `[]` stays `[]`, a new article is `numbered`, a saved `author_year` is returned, and the `Author` rules. Mutation-checked: dropping authors from the summary, not returning the style, and allowing both kinds of author were each caught. Throwaway database: upgrade from empty to 0015 with a paper and an article inserted at 0014 (both get the defaults), JSONB authors stored in order, a new article defaults to `numbered`, downgrade removes all three columns, re-upgrade clean; then dropped. Applied to the real database: at 0015, CAT-Q's paper has unknown details, its article is `numbered` with its content intact, and the API still serves projects.

## Details at import (FR-006, FR-011)

- [ ] T003 `app/ingestion/names.py`: split an arXiv author string into family/given (particles, suffixes, single names, organizations). Unit tests for each rule, including `Aidan N. Gomez`, `Sam van Gool`, `Martin Luther King Jr.`, `Plato`, `ATLAS Collaboration`.
- [ ] T004 arXiv: parse authors (via `names.py`) and the `<published>` year from the Atom entry that already supplies the title; `fetch_arxiv_pdf` returns them with the title. Add a batched details lookup for several IDs in one request (for T007). Tests against recorded Atom responses: authors in order, first-version year, a throttled or failed lookup giving no details while the download still succeeds.
- [ ] T005 CrossRef: `DoiResolution.authors`/`year` from `author` (people and `{name}` organizations) and `issued`. `ImportedPaper` carries both, and the import stores them; a preprint fallback stores arXiv's. Unit tests with recorded CrossRef JSON (including the 375-author Belle II record) plus contract tests: an arXiv import, a DOI import and a preprint import each store the right authors and year; missing details never fail an import; an upload stores `null` and makes no lookup.

## Formatting (FR-004, FR-009)

- [ ] T006 `app/articles/citation_style.py`: in-text names (1 / 2 / 3+ authors, organizations, title fallback, `n.d.`), letters for colliding cited names, reference entries (APA author lists up to 20, then 19…last; initials; arXiv ID or DOI), author-year ordering (accent- and case-insensitive, `n.d.` first), numbered entries, and removed sources. Unit tests for every rule in plan.md decision 4.

## API (FR-001, FR-002, FR-007, FR-008)

- [ ] T007 Articles: `citation_style` in `ArticlePatch`; `citation_display` (`names`, `entries`) in every `ArticleRead`. Switching to author-year looks up, once, the project's papers with an arXiv ID or DOI and no authors (batched arXiv request, CrossRef per DOI, 15s deadline). Contract tests: switching changes neither `content` nor `references`; switching back is lossless; the lookup runs only for eligible papers, stores answered results (including empty lists), leaves unreachable ones `null` for a retry, and never runs for uploads; the deadline returns the article with title fallbacks.
- [ ] T008 Documents: `PATCH /api/documents/{id}` accepts optional `title`, `authors`, `year`, changing only what's sent, with the validation in plan.md decision 7. Contract tests for each field alone, clearing a year, an organization line, and each validation error. Existing rename tests keep passing.

## Export (FR-010)

- [ ] T009 `html_to_markdown` / `html_to_docx`: author-year labels in place of `[N]`, and a `References` section built from `entries`, with DOIs as links; none when there are no citations. The export endpoint passes `citation_display`. Tests for both formats and both styles, including a removed source and an article without citations.

## UI (FR-001, FR-003, FR-008, FR-009)

- [ ] T010 `lib/api.ts` types and calls. The citation node view and label decorations: labels from the style and `citation_display.names`, rebuilt on change without touching the document; `getHTML()` still saves `[N]`. A manual insert gets the right label at once.
- [ ] T011 The style dropdown in `ArticleView`'s action row: disabled while an AI action runs, PATCHes the style, applies the returned article, persists across reload.
- [ ] T012 `ReferencesPanel` renders `entries` per style, with a missing-details marker and "Add details". `DocumentDetailsDialog` replaces the Rename dialog in `DocumentMenu` and also opens from the panel; after a save in Write, the article is refetched. Check the References panel prints after the body (PDF export).
- [ ] T013 Playwright (API mocked), `tests/e2e/author-year.spec.ts`: switching renders `(Name, Year, p. N)` and back to the same `[N]`; the style survives a reload; clicking an author-year citation opens its page; a manual insert in author-year style; the panel's order and "Add details" → dialog → save → citation updated; the details dialog from the paper menu (title, authors textarea, year, validation message); a removed source.

## Verification

- [ ] T014 Live check against the real services. Details lookups called directly, with no import or ingestion and so no embedding calls: an arXiv paper, a journal DOI, the Belle II DOI (organization + 375 authors), and an old-style arXiv ID. In the app, on CAT-Q (an upload): switch to author-year, see the title fallback, add details by hand, export Markdown, Word and PDF, then switch back. Restore CAT-Q's style afterwards if the owner wants it unchanged. Then the full backend, e2e and `tsc` suites.
