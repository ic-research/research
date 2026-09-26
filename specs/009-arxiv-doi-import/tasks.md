# Tasks: arXiv / DOI Import

- [x] T001 Spec, clarifications (Unpaywall email, duplicates, metadata), and plan — external API shapes checked against the live services (see plan.md)

## Guarded download (FR-004, FR-005)

- [x] T002 `app/ingestion/pdf_fetch.py`: `fetch_pdf(url)` — https only; manual redirects (max 5), each hop's host resolved and refused if loopback/private/link-local/reserved/multicast; streaming 20MB cap; `%PDF` signature required. Distinguishes "answered but not a PDF" from "network failure" for the caller. Also: no credentials in URLs, no cookies carried between hops, no proxy/`.netrc` from the environment (`trust_env=False`; a proxy would make the address check meaningless); IPv4-mapped IPv6 addresses unwrapped before checking; a web page is abandoned after its first bytes instead of downloaded in full; a 5xx counts as unreachable (retry may help). Live check from the api container: arXiv PDF downloaded; `https://localhost:8000` refused; Nature's CrossRef-listed PDF link for an open-access paper returned a bot-check page, correctly rejected (see plan.md "Findings During Implementation").
- [x] T003 Unit tests (`httpx.MockTransport` + an injected resolver): http refused; private address refused, including via a redirect from a public host; redirect loop capped; oversize stream stopped mid-download; HTML page with a 200 rejected; real PDF accepted. 30 tests in `test_pdf_fetch.py`: also 12 kinds of non-public address, mixed public/private resolution, credentials, relative redirects, cookies not carried, 403 vs 503 vs network vs DNS failure, declared vs streamed oversize, and the default client's `trust_env=False`. Mutation-checked: removing the per-hop check, cookie clearing, the multicast check, or the early signature check each fails its own test.
- [x] T004 Move arXiv's download onto `fetch_pdf`; existing `test_arxiv.py` and arXiv contract tests pass unchanged. They did, but they only cover link parsing, and the contract tests stub the download out entirely, so 9 download tests were added: title + PDF, arXiv's redirect to the versioned PDF, title-lookup fallback, 404 / not-a-PDF / network / oversize each mapped to today's exact messages (`PdfFetchError` gained `status` to keep "Could not download…" apart from "did not return a PDF"), and the download going through the address guard (mutation-checked: a plain GET fails 6 of them). Existing bug found live: arXiv's query API answers 406 for versioned ids (`1706.03762v5`) and for old-style ids (`hep-th/9901001`) alike, so those papers were named after their id instead of their title. Versioned ids are fixed (the title is looked up without the version). Old-style ids still fall back to the id: every query form tried returns 406, and they're pre-2007 papers, so this is left as a known gap.

## DOI resolution (FR-002, FR-003, FR-007, FR-010)

- [ ] T005 `parse_doi()` for `10.x/…`, `doi:`, `https://doi.org/…`, `https://dx.doi.org/…` (case-insensitive, lower-cased result); `parse_import_reference()` in `importer.py` tries arXiv first and maps `10.48550/arXiv.X` to arXiv id `X`. Unit tests for each form, plus rejection of look-alikes (`10.1234` with no suffix, other hosts' URLs)
- [ ] T006 `unpaywall_email` setting (+ commented `UNPAYWALL_EMAIL` in `.env.example`)
- [ ] T007 `resolve_doi()`: CrossRef lookup (title with tags stripped; `application/pdf` links; `has-preprint` arXiv relations in both `arxiv` and `10.48550` DOI forms); Unpaywall locations when the email is set, published/accepted before submitted; doi.org handle check only after a CrossRef 404. Returns ordered candidates, title, preprint arXiv id
- [ ] T008 Unit tests with recorded-shape responses: open-access via Unpaywall; open-access via a CrossRef link; Unpaywall skipped (no request at all) when no email is set; CrossRef 404 + handle `100` → not found; CrossRef 404 + handle `1` → no open-access; preprint relation in both forms
- [ ] T009 `import_paper()`: try candidates in order until one is a PDF; preprint fallback through the arXiv path with the preprint's title and an `import_note`; outcome mapping per the plan's error contract (`no_open_access` when anything answered, `source_unreachable` only when nothing did). Unit tests for each outcome, including "publisher link returns a login page, preprint succeeds"

## Duplicates (FR-011)

- [ ] T010 `document.arxiv_id` / `document.doi` + Alembic `0013`, backfilling `arxiv_id` from `source_filename` for existing arXiv imports (new- and old-style ids)
- [ ] T011 `ingest_upload`: duplicate check right after parsing and again after DOI resolution (before any PDF download) → 409 `already_in_project` with `document_id`; store both ids on the new document. Contract tests: same arXiv id twice (and with a different version suffix); DOI whose preprint is already in the project; same paper in another project is allowed; uploaded files never flagged

## API + UI (FR-001, FR-008, FR-009)

- [ ] T012 Wire `import_paper()` into `ingest_upload` with the error contract; `DocumentSummary.import_note`. Contract tests for every error code and for a successful DOI import (title, ids stored, ingestion enqueued)
- [ ] T013 `UploadDialog`: field labelled "arXiv link or DOI" with an example placeholder; updated empty-input copy; `already_in_project` shows the message with an "Open paper" link; `import_note` shown as a toast after the redirect
- [ ] T014 `uploadDocument()`: when it created the project itself (Home) and the import fails, delete that project before rethrowing (plan: Scope Corrections)
- [ ] T015 Playwright (API mocked): DOI import success lands on the paper; `no_open_access` message shown and nothing added; duplicate shows "Open paper" and it opens the existing paper; preprint toast; a failed import from Home leaves no "Untitled project" in the sidebar

## Verification

- [ ] T016 Live check against the real services in a scratch project: an open-access DOI, an arXiv DOI, a paywalled DOI, a nonexistent DOI, and a repeat import. Then the full backend, e2e and `tsc` suites
