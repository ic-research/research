# Implementation Plan: Cross-Project Search

**Branch**: `010-cross-project-search` | **Date**: 2026-09-27 | **Spec**: [spec.md](./spec.md)

## Summary

One endpoint, `GET /api/search?q=…&meaning=0|1`, returns results already grouped by project.

- **Word search** runs on every call. It matches project titles, paper titles, notes and drafts in Python against rows loaded with the session, which is the codebase's existing pattern (see "Where matching runs").
- **Meaning search** runs only when `meaning=1`, which the search box sends on Enter. It embeds the query through the existing provider layer and queries the one shared vector collection with no filter. It keeps passages above a minimum similarity whose paper still exists.
- **Pages are found on the server, per search.** For each passage result, the server searches the paper's original PDF text with PyMuPDF (the same library that produced the passage) for the passage's opening words, and returns the page. Opening the result then uses the viewer's existing page jump.
- **Failures stay separate.** If meaning search fails, the response still carries the word matches, plus a `meaning.error` explaining why.

## Technical Context

**Language/Version**: Python 3.12 FastAPI; TypeScript on Next.js 16 + React 19
**Primary Dependencies**: None new. `qdrant-client`, the provider layer's `get_embeddings()`, and PyMuPDF (`fitz`) are already installed.
**Storage**: None new. Reads `project`, `document`, `note` and `article`, plus the existing `document_chunks` collection, whose points already carry `project_id`, `text` and `source_locator`.
**Testing**: pytest for matching, snippets, grouping, meaning search (fake embeddings and a fake Qdrant client), and the page finder (PDFs generated with PyMuPDF inside the tests). The web app has no unit-test runner, only Playwright, so every rule that can be server-side is. Playwright covers the search box and deep links, with the API mocked.

## What the Codebase Actually Has

Checked while writing the spec and this plan (2026-09-27):

| Fact | Consequence |
|------|-------------|
| One Qdrant collection, `document_chunks`, with payload indexes on `document_id` and `project_id`. Each point carries `text` (markdown) and `source_locator`. | Meaning search is one unfiltered `query_points`. The snippet and section come straight from the payload, with no Postgres round trip for the text. |
| The live collection's vectors are **3072-dimensional** (the current embedding model). The code's `DEFAULT_EMBEDDING_DIM` says 1024. | Compare the query vector's length with the collection's configured size. A mismatch means the embedding model in Settings changed since the papers were indexed: report `model_mismatch` rather than let Qdrant fail. |
| `source_locator` is a heading path (`**1. Introduction**`) or `chunk N`. There's no page anywhere. Parsing is `pymupdf4llm.to_markdown(doc)` over the whole document. | A page can only be recovered by searching the page text, as clarified. Markdown (`**`) is stripped from sections and snippets. |
| The vector store held 21 points for a paper already deleted (an ingestion race, flagged separately). | Meaning results are always filtered against the set of existing document ids from Postgres (FR-005), whatever the index holds. |
| The viewer's `findQueryHits` is an exact substring match over each page's text pieces **joined with no separator**, with no whitespace, hyphenation or ligature handling. | Finding pages in the browser would miss passages that cross a line break (see "Where pages are found"). |
| `ResearchWorkspace` reads only `?paper=`; its tab is state (`chat` by default). `PdfViewer` already supports `initialPage` + `jumpRequest` (spec 007). | Add `?tab=notes`, `?page=N` and `?section=…` deep links. The page jump itself already exists. |
| `Navbar.tsx` is 12 lines: the app name only. | The search box is new UI with room to fit. |
| `lookups.rows_for` filters in Python because `FakeAsyncSession` ignores SQL `WHERE`. | Word matching in Python, consistent with every other lookup here and testable with the existing fake session. |

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| API shape | One `GET /api/search?q=&meaning=0\|1` returning grouped results + `meaning: {ran, error}`. Not two endpoints. | Grouping and ordering (FR-006) are then server-side rules pytest can pin down, instead of a merge in the browser, where there are no unit tests. The box calls `meaning=0` while typing and `meaning=1` on Enter. The response to Enter has both kinds. |
| Where matching runs | Python, over rows loaded from the session: case-insensitive substring match on normalized text, with drafts' HTML stripped **before** matching (a search for "span" must not hit markup) and notes' markdown symbols ignored. | Matches the codebase's `rows_for` pattern and the test fake. A single-user library is a few dozen projects and papers, well within SC-002. Revisit with Postgres full-text search only if that stops being true (Complexity Tracking). |
| Snippets and highlights | Server builds a ~160-character window around the first match, whitespace collapsed, with `highlights: [[start, end], …]` offsets into that snippet. The browser renders the offsets as `<mark>` spans. | No HTML from the server, so no `dangerouslySetInnerHTML`. The snippet rules are unit-tested once. |
| Caps | Per project: at most 5 paper-title matches (plus `more` count). One result each for the note and the draft (a project has one of each), with `match_count`. Meaning: top 10 passages overall, at most 3 per paper. | FR "very common word" edge case. Keeps the panel scannable. |
| Group order | Rank by the group's best result: project title (0) → paper title (1) → note or draft (2) → passage (3, then by similarity). Within a group: word matches before passages (FR-006), passages by similarity. | Deterministic and explainable. "Best match" needs one scale across kinds, and exact word matches outrank "close in meaning". |
| Meaning search | `get_embeddings().embed_query(q)` (Principle III), dimension check against the collection, `query_points(query=vector, limit=40, score_threshold=MIN)` with no filter, then drop points whose `document_id` isn't an existing document, then apply the per-paper cap and top 10. | Over-fetches so the existence filter and per-paper cap still leave up to 10. `score_threshold` enforces FR-004 inside Qdrant. |
| Minimum similarity | Setting `search_min_similarity`. Its default is **calibrated in T010** against the live index with relevant and unrelated queries, not guessed. | Cosine scores depend on the embedding model. A made-up number would either hide real matches or pad the list. |
| Meaning errors | `no_embedding_key`, `provider_failed`, `index_unavailable`, `model_mismatch`, each with a one-line message. Raised inside the meaning step, caught by the endpoint, and word results returned regardless (FR-009). | SC-004. The spec's edge case wording is the message source. |
| Where pages are found | **Server-side, per search** (`app/search/pages.py`). For each passage result's paper, the original PDF's page texts are extracted with PyMuPDF and cached per document id + file modification time. They're normalized (NFKC for ligatures, joining `-` + line break hyphenation, lowercase, all whitespace removed). A few candidate phrases taken from the passage's plain text (words 1–8, 5–12, 9–16, …) are normalized the same way. The first page containing any candidate wins. No match, or not a PDF → `page: null`, and the result carries its `section`. | This implements the clarified answer ("find it on open, by searching the paper's text for the passage's opening words; no re-processing"), but on the server, a deliberate deviation from its wording. Reasons: (1) the browser's `findQueryHits` can't match across line breaks or hyphenation, while normalized server text can. (2) The passage text came from PyMuPDF, so the same library's page text matches it far better than pdf.js's text layer. (3) The page is known when results are shown, so a passage says "p. 4" before it's opened. (4) Opening one reuses the existing `initialPage` jump. (5) It's pytest-testable. Still found, not stored. |
| Deep links | Passage with a page: `/projects/{p}?paper={d}&page={n}`. Without: `…?paper={d}&section={heading}`, where the workspace shows "This passage is in {section}". Note: `/projects/{p}?tab=notes`. Draft: `/projects/{p}/write`. | Plain URLs: shareable within the app, work on reload, and each is a small, testable addition to the workspace. |
| Search box behavior | Word search debounced 250ms at ≥2 characters. Enter runs meaning search (with "Searching passages…" while it runs). A newer request always wins over an older, slower one. Esc or clicking outside closes. Choosing a result closes the panel. No keyboard shortcut or filters in this phase. | FR-002/FR-003. Stale-response guarding prevents an old "and" response from overwriting "and…" results. |

## Response Shape

```json
{
  "query": "routing collapse",
  "groups": [
    {
      "project": { "id": "…", "title": "CAT-Q" },
      "results": [
        { "kind": "paper", "document_id": "…", "title": "…", "snippet": "…", "highlights": [[4, 11]] },
        { "kind": "note", "snippet": "…", "highlights": [[20, 27]], "match_count": 3 },
        { "kind": "passage", "document_id": "…", "title": "…", "snippet": "…", "section": "1. Introduction", "page": 4, "similarity": 0.61 }
      ],
      "more_papers": 0
    }
  ],
  "meaning": { "ran": true, "error": null }
}
```

`kind` is one of `project`, `paper`, `note`, `draft`, `passage`. When `meaning.error` is set, it is `{ "code": "model_mismatch", "message": "…" }`.

## Constitution Check

- **Principle III (Provider-agnostic AI)**: The query is embedded through `get_embeddings()`, the same layer ingestion uses. No vendor SDK is called directly.
- **Principle V (Local-first, single user)**: No new service or index. Word search needs no AI provider at all.
- **Principle VI (Test the contract)**: Which results appear, their order, snippets, the page found, and the degradation path are all deterministic code, tested with fake embeddings, a fake Qdrant client, and generated PDFs. Only T010's calibration uses the real model, and it sets a number rather than asserting on model output.
- **Principle VII (Simplicity)**: No new dependency, table or column. Matching in Python at this scale. Pages found on demand, not stored.

## Project Structure

```
apps/api/app/search/__init__.py
apps/api/app/search/text.py        # normalize, find matches, snippet + highlight offsets
apps/api/app/search/words.py       # word search over projects / papers / notes / drafts
apps/api/app/search/meaning.py     # embed + query + existence filter + errors
apps/api/app/search/pages.py       # page of a passage in its PDF (cached page texts)
apps/api/app/search/results.py     # grouping + ordering + caps
apps/api/app/api/search.py         # GET /api/search
apps/api/app/main.py               # include the router
apps/api/app/models/schemas.py     # SearchRead, SearchGroup, SearchResult, MeaningStatus
apps/api/app/config.py             # search_min_similarity
apps/web/lib/api.ts                # search() + types
apps/web/components/search/SearchBox.tsx
apps/web/components/layout/Navbar.tsx
apps/web/components/research/ResearchWorkspace.tsx   # ?tab=notes, ?page=, ?section=
```

## Complexity Tracking

- **Python-side matching loads every note and draft per keystroke search.** That's fine for one researcher's library (dozens of rows); it's the codebase's existing pattern, and it keeps the fake session usable in tests. If the library grows to where SC-002 slips, move word matching to Postgres (`ILIKE` or `tsvector`) behind the same function.
- **Page finding opens PDFs during a search.** It runs only for meaning searches (Enter), on at most 10 results (a few distinct papers), with page texts cached per document. The first search after a restart pays the extraction (milliseconds per page with PyMuPDF). The cache is keyed by file modification time, so a replaced file isn't served stale text.
- **Server-side page finding deviates from the clarification's wording** ("the viewer's existing text search"), for the reasons in Design Decisions. The behavior the researcher sees is the one agreed: found on open, no re-processing, a section note when it can't be found.
