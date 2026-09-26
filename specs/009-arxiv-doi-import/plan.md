# Implementation Plan: arXiv / DOI Import

**Branch**: `009-arxiv-doi-import` | **Date**: 2026-09-26 | **Spec**: [spec.md](./spec.md)

## Summary

DOI import extends the arXiv import that already ships, on the same endpoint (`POST /api/projects/{id}/documents`, `url` form field) and the same dialog field. The pasted text is only ever *parsed*, never fetched. A new resolver turns a DOI into a short, ordered list of candidate PDF locations: Unpaywall (only when `UNPAYWALL_EMAIL` is set), then CrossRef's publisher PDF links, then a recorded arXiv preprint. It tries each until one returns a real PDF. Every download (arXiv's included, after a small refactor) goes through one guarded fetcher. It allows https only, refuses private addresses on every redirect hop, caps size while streaming, and requires the `%PDF` signature. Each imported paper stores its arXiv ID and/or DOI so a second import into the same project stops with a pointer to the first.

## Technical Context

**Language/Version**: Python 3.12 FastAPI; TypeScript on Next.js 16 + React 19
**Primary Dependencies**: None new. `httpx` (already used by `app/ingestion/arxiv.py`) for requests, and the standard library's `ipaddress`/`socket` for the address guard.
**Storage**: `document.arxiv_id` and `document.doi`, both nullable strings (Alembic `0013`). A backfill sets `arxiv_id` on papers already imported from arXiv.
**Testing**: pytest with `httpx.MockTransport` (built into httpx, so no `respx`) for the parser, resolver and guarded fetcher. The contract tests monkeypatch the import step, as the existing arXiv contract tests do. Playwright covers the dialog's messages and the duplicate link (API mocked).

## What the external services actually return

Checked against the live APIs on 2026-09-26, because several of these decide the design:

| Fact | Consequence |
|------|-------------|
| CrossRef `GET /works/{doi}` gives `title` as a list, which may contain inline HTML like `<i>`, and `link[]` entries with `content-type` and `intended-application` (`text-mining`, `similarity-checking`). The URLs are publisher URLs; some are open and some are paywalled. | CrossRef PDF links are candidates, not answers. A paywalled one returns HTML or a 403, and the `%PDF` check rejects it (FR-005). Tags are stripped from titles. |
| CrossRef returns a 404 (not JSON) for DOIs it didn't register, **including arXiv's own `10.48550/arXiv.*` DOIs**, which DataCite registers. | arXiv DOIs are recognized by prefix before any lookup (FR-002). A CrossRef 404 alone doesn't mean "doesn't exist". |
| `https://doi.org/api/handles/{doi}` gives `responseCode: 1` when the DOI exists, and `100` when it doesn't. This works for every registrar. | Used only after a CrossRef 404, to tell "not found" apart from "exists, but no open-access copy we can find" (e.g. a DataCite dataset). |
| CrossRef `relation.has-preprint[]` gives arXiv preprints as either `{id-type: "arxiv", id: "2302.04668v2"}` or `{id-type: "doi", id: "10.48550/arXiv.…"}`. Other preprint servers (bioRxiv `10.1101`, Research Square) appear as ordinary DOIs. | Both arXiv forms are handled; other preprint servers are out of scope (spec FR-003 names arXiv only). |
| Unpaywall `GET /v2/{doi}` without `?email=` returns 422 "Email address required". Its locations carry `url_for_pdf` and `version` (`publishedVersion` / `acceptedVersion` / `submittedVersion`). | Unpaywall is used only when `UNPAYWALL_EMAIL` is set (FR-010). A `submittedVersion` location counts as a preprint for the notice in FR-009. |

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Entry point | Keep `POST /api/projects/{id}/documents` with `url`; no `/papers/import` | arXiv import already lives there, the dialog already posts there, and a second route would duplicate validation, storage and enqueueing (Principle VII). |
| Recognizing input | `parse_import_reference(text)` → arXiv ID or DOI or nothing. arXiv is tried first, and a `10.48550/arXiv.X` DOI maps to arXiv ID `X`. | One parse step decides the path before any network call, and the pasted text stays data, never a URL to fetch (FR-004). |
| Candidate order for a DOI | Unpaywall published/accepted versions → CrossRef `application/pdf` links → Unpaywall submitted versions → arXiv preprint via the existing arXiv path | Unpaywall is the most complete open-access index. CrossRef links cost nothing extra because the lookup is already made for the title. Every published version comes before any preprint, so a published version wins when one exists. (Refined in T007: the first draft put all Unpaywall locations first, which would try an Unpaywall preprint before the publisher's own PDF.) |
| Deciding "no open-access copy" vs "unreachable" | Try every candidate. If none gives a PDF, the result is `source_unreachable` when no candidate *answered*, and `no_open_access` otherwise. A network failure or a 5xx server error doesn't count as an answer; a 4xx, a non-PDF body, a refused address or an oversize file does. | A paywall answers (403, or an HTML login page), while a network failure or a server error might go away on retry. That separates the two messages in FR-008 without guessing. |
| Download guard | One `fetch_pdf(url)` in `app/ingestion/pdf_fetch.py`. It requires https, follows redirects **manually** (at most 5), resolves each hop's host and refuses loopback, private, link-local, reserved and multicast addresses, streams with the 20MB cap, and requires `%PDF`. arXiv's download is refactored onto it. | CrossRef and Unpaywall return URLs the app didn't choose, so they get the same caution as user input. One guarded downloader is easier to trust than two. |
| Duplicate check | Compare the reference's arXiv ID (version stripped) or lower-cased DOI with the project's documents, first right after parsing and again after the DOI lookup reveals a preprint's arXiv ID. Both checks run before any PDF download. | Meets FR-011's "stop before downloading" in both cases. No unique index: the dialog already blocks double submits, and `FakeAsyncSession` couldn't test one anyway. |
| Preprint notice | `DocumentSummary` gains an optional `import_note` string, set only when a preprint was used. The dialog shows it as a toast. The toast lives in the root layout, so it survives the redirect to the paper. | It tells the researcher once, in the moment (FR-009), without adding a stored field. |
| Titles | CrossRef `title[0]` with tags stripped and whitespace collapsed. The arXiv title when the preprint was used. Otherwise the DOI. | FR-007. The arXiv fallback already exists. |

## Error Contract

All failures return before anything is stored. The dialog shows `message` as it does today.

| `error` | Status | When | Message (draft) |
|---------|--------|------|-----------------|
| `unsupported_url` | 422 | Not an arXiv reference or DOI (existing code, new wording) | "Paste an arXiv link or ID, or a DOI such as 10.1038/s41586-021-03819-2." |
| `doi_not_found` | 422 | doi.org says the DOI doesn't exist | "That DOI doesn't exist. Check it for typos." |
| `no_open_access` | 422 | The DOI exists, but no candidate gave a PDF | "Couldn't find a copy of this paper that can be downloaded automatically. Download the PDF from the publisher and add it as a file." (Not "no open-access copy": see the T002 finding below; open papers end up here too.) |
| `source_unreachable` | 502 | Every attempt failed at the network level | "Couldn't reach the paper's source. Check your connection and try again." |
| `already_in_project` | 409 | Duplicate (FR-011); body also has `document_id` | "This paper is already in this project." |
| `file_too_large` / `download_failed` | 422 / 502 | Existing arXiv errors, unchanged | unchanged |

## Constitution Check

- **Principle I (Spec-driven)**: This plan follows the approved spec. The arXiv half is recorded after the fact, and nothing in it changes except the shared download guard and the duplicate check, both of which the spec calls for.
- **Principle III (Provider-agnostic AI)**: Not applicable; no model calls.
- **Principle V (Local-first, single user)**: Unpaywall is off unless the owner opts in with an email. No account or key is needed for anything else.
- **Principle VI (Test the contract)**: Every outcome (candidate order, the "no open-access" vs "unreachable" split, the guard's refusals, duplicate detection) is decided by deterministic code and tested with fixed, mocked HTTP responses. No test depends on a live service.
- **Principle VII (Simplicity)**: No new dependency, route or table: two nullable columns and one optional response field.

## Project Structure

```
apps/api/app/config.py                         # + unpaywall_email: str | None
.env.example                                   # + # UNPAYWALL_EMAIL=
apps/api/app/ingestion/pdf_fetch.py            # new: fetch_pdf(url) — https, address guard per hop, size cap, %PDF
apps/api/app/ingestion/arxiv.py                # download moves onto fetch_pdf; parse unchanged
apps/api/app/ingestion/doi.py                  # new: parse_doi(), resolve_doi() -> candidates + title + preprint arXiv id
apps/api/app/ingestion/importer.py             # new: parse_import_reference(), import_paper() -> bytes, title, ids, note
apps/api/app/models/document.py                # + arxiv_id, doi
apps/api/alembic/versions/0013_document_source_ids.py   # columns + arxiv_id backfill
apps/api/app/api/documents.py                  # ingest_upload uses importer; duplicate check; error contract
apps/api/app/models/schemas.py                 # DocumentSummary.import_note
apps/web/components/library/UploadDialog.tsx   # label, copy, duplicate link, preprint toast
apps/web/lib/api.ts                            # UploadError.documentId; clean up the project a failed Home import created
```

## Complexity Tracking

- **Changing a shipped path.** arXiv downloads move onto the shared guarded fetcher. They only ever fetch `arxiv.org`, so the guard shouldn't change behavior, and the existing arXiv tests must stay green unchanged to show it.
- **The backfill is a heuristic.** Papers imported from arXiv before this change have no stored ID, only a `source_filename` of `{arxiv_id}.pdf` (old-style IDs with `/` stored as `_`). The migration sets `arxiv_id` where the filename parses as an arXiv ID. An *uploaded* file that happens to be named like `1706.03762.pdf` is almost certainly that same arXiv paper, so treating it as one is the right call.
- **Known limitation: DNS rebinding.** The guard resolves a host and then connects. A hostile DNS server could answer differently the second time. For a single-user local app fetching from URLs that CrossRef and Unpaywall return, this is accepted rather than pinning connections to the checked address.

## Scope Corrections Found While Planning

- **Failed imports from Home leave an empty project behind.** Without a `projectId`, `uploadDocument()` creates an "Untitled project" first and only then imports. Today, a failed arXiv import leaves that empty project behind, and DOI imports will fail much more often (paywalls). That breaks SC-003, so `uploadDocument()` deletes the project it created when the import fails.

## Findings During Implementation

- **T002: publisher sites block scripted downloads, even for open-access papers.** In a live check, the CC-BY AlphaFold paper's CrossRef-listed PDF link (`nature.com/articles/…pdf`) returned a 3KB "Client Challenge" page (a bot check that needs a real browser running JavaScript), with or without cookies. The fetcher correctly reports it as "answered, not a PDF". Getting past it would mean faking a browser, which FR-006/FR-010 rule out. Consequences:
  - The `no_open_access` message is worded as "couldn't find a copy that can be downloaded automatically", because the paper may well be open access.
  - CrossRef publisher links will often fail. Unpaywall (repository copies such as PubMed Central and arXiv) will carry most DOI imports, so `.env.example` and the dialog's failure message should make clear that setting `UNPAYWALL_EMAIL` finds more papers.
