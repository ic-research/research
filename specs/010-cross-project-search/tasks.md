# Tasks: Cross-Project Search

- [x] T001 Spec, clarifications (passage location, drafts), and plan. The codebase was surveyed first: vector payload and dimension, missing pages, viewer find behavior, and the orphaned points (see plan.md)

## Word search (FR-002, FR-007)

- [x] T002 `app/search/text.py`: normalize text for matching (strip HTML and markdown symbols, collapse whitespace, case-fold); find match positions; build a ~160-character snippet around the first match with `highlights` offsets into the snippet and a `match_count`. Unit tests, including matches at the very start and end, a match spanning markdown (`**routing** collapse`), HTML never matched (`span`), and non-ASCII text. `plain_text()` (reused later for passage snippets), `find_matches()`, `match_text()`. Case-insensitive matching uses a regex rather than lower-casing, because lower-casing can change a string's length (`"İ"`) and shift every highlight after it. Any whitespace in the query matches any whitespace in the text. Regex characters in the query are literal. Snippets are cut at word boundaries with `…` where trimmed; matches outside the window are counted but not highlighted. 78 tests in `test_search_text.py`. Mutation-checked: ignoring HTML, lower-casing, and forgetting the ellipsis in offsets were each caught at once. Cutting mid-word at first **wasn't**: the test happened to put the window edges on word boundaries. It was replaced with a 49-case test that moves each edge through every position inside a word, which now fails 35 cases per side when the widening is removed.
- [ ] T003 `app/search/words.py`: word search over project titles, paper titles, notes, and drafts (title + text) across all projects; ≥2 characters; per-project caps (5 papers + `more_papers`; one note and one draft result with `match_count`). Tests with `FakeAsyncSession`: each kind found, case-insensitive, short query returns nothing, caps and counts, empty notes/drafts ignored

## Meaning search (FR-003, FR-004, FR-005, FR-009)

- [ ] T004 `search_min_similarity` setting (placeholder default until T010) and `app/search/meaning.py`: embed via `get_embeddings()`; compare the vector's length with the collection's size (`model_mismatch`); `query_points` with no filter, over-fetching with `score_threshold`; drop points whose document no longer exists; at most 3 per paper, top 10; map failures to `no_embedding_key` / `provider_failed` / `index_unavailable` / `model_mismatch`. Unit tests with fake embeddings and a fake Qdrant client, including an orphaned point never returned and each error code
- [ ] T005 `app/search/pages.py`: the page of a passage in its paper's original PDF. Cached page texts (keyed by document id + file mtime), normalized with NFKC, joined hyphenation and whitespace removed, trying candidate phrases from the passage; `None` for non-PDFs, missing files, or no match. Tests with PDFs generated in the test: the passage on page 3 → 3; text that crosses a line break; a hyphenated word; an `ﬁ` ligature; a repeated heading → first page; a missing file → `None`

## Endpoint (FR-006, FR-008)

- [ ] T006 `app/search/results.py` + `GET /api/search`: group by project, order groups by best result (project title → paper title → note/draft → passage by similarity), word matches before passages within a group; `meaning=1` adds passages with `page`/`section`; a meaning failure returns word results plus `meaning.error`, never an error response. Contract tests: grouping and order, `meaning=0` never embeds (asserted), each meaning error still returns word results, deleted papers absent

## UI (FR-001, FR-007, FR-008)

- [ ] T007 `lib/api.ts` `search()` + `components/search/SearchBox.tsx` in the navbar. Word search debounced 250ms at ≥2 characters; Enter runs meaning search with a "Searching passages…" state; a newer request always wins; results grouped under project headings, each labelled with its kind, highlights rendered as `<mark>` from offsets (no HTML injection); passages show section and page; "No matches"; the meaning-unavailable note; Esc / click outside / choosing a result closes the panel
- [ ] T008 Workspace deep links: `?tab=notes` opens the Notes tab; `?page=N` opens the main viewer at page N (existing `initialPage` jump); `?section=…` shows "This passage is in …" when a passage's page wasn't found
- [ ] T009 Playwright (API mocked): typing shows grouped results with highlights and sends no meaning search; a 1-character query sends nothing; Enter shows passages; a project, paper, note (→ Notes tab), draft (→ Write) and passage (→ page 4 of the multipage fixture) each open the right place; a passage without a page shows the section note; the meaning-unavailable note keeps word results; a slow stale response doesn't overwrite newer results

## Verification

- [ ] T010 Calibrate against the live index (CAT-Q's 49 passages). (1) Page finder hit rate across all 49 passages: no embedding calls, since it's pure text matching; target ≥90%, tune the candidate phrases if lower. (2) `search_min_similarity`: similarity scores for a handful of paraphrase queries (should match) and unrelated queries (should return nothing). That's a few paid embedding calls. Set the default between the two, and record the numbers
- [ ] T011 Live check in the real app: word search finds CAT-Q by project, paper, note and draft; a paraphrase finds the right passage and opens it on its page; meaning search with the vector store stopped still shows word results with the note. Then the full backend, e2e and `tsc` suites
