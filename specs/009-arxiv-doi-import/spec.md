# Feature Specification: arXiv / DOI Import

**Feature Branch**: `009-arxiv-doi-import`

**Created**: 2026-09-26

**Status**: Draft

**Input**: User description (plans/next_phase_plan.md, Spec 009): "Eliminate the download-then-upload friction. The researcher pastes an arXiv URL, arXiv ID, or DOI and the system fetches the PDF automatically and ingests it into the current project." Confirmed with the project owner: support both arXiv and DOI.

**Partly retroactive**: arXiv import already exists and ships today (the "arXiv link" field in the upload dialog, `app/ingestion/arxiv.py`, and the `url` field on `POST /api/projects/{id}/documents`) with no spec. User Story 1 records that behavior so it can be reviewed. Everything about DOIs is new work.

## Clarifications

### Session 2026-09-26

- Q: Unpaywall needs an email address on every request. How should DOI import handle that? → A: An optional `UNPAYWALL_EMAIL` in `.env`. Unpaywall is used only when it's set; otherwise only CrossRef-listed PDFs and arXiv preprints are tried. No email is sent unless the owner sets one.
- Q: What happens when a paper already in the project is imported again? → A: Stop and point to the existing paper, with a way to open it. This needs each imported paper's arXiv ID/DOI stored, and it applies to arXiv imports too (today they can be duplicated).
- Q: Store bibliographic metadata (authors, year, venue) beyond the title? → A: Title only for now. Nothing displays the rest yet; it can be added when author-year citations or bibliography export need it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Add an arXiv paper from its link or ID (Priority: P1) — already built

The researcher finds a paper on arXiv. Instead of downloading the PDF and uploading it, they paste the arXiv link (`https://arxiv.org/abs/1706.03762`, a `/pdf/` link, a versioned link) or the bare ID (`1706.03762`, `arXiv:1706.03762`, or an old-style ID like `hep-th/9901001`) into the upload dialog and choose Add. The paper appears in the project under its arXiv title, first as processing and then as ready, just like an uploaded file.

**Why this priority**: arXiv is where most papers this tool is used on are first read. It's already in the product and just needs to be on record.

**Independent Test**: Paste `https://arxiv.org/abs/1706.03762` into the upload dialog. The paper appears as "Attention Is All You Need", becomes ready, and opens in the viewer.

**Acceptance Scenarios**:

1. **Given** the upload dialog is open, **When** the researcher pastes any supported arXiv link or ID and chooses Add, **Then** the paper is added to the project, titled with its arXiv title (falling back to the ID if the title lookup fails), and goes through processing → ready like an uploaded PDF.
2. **Given** a link to a site other than arXiv, **When** they choose Add, **Then** nothing is fetched, and they're told which kinds of link are supported.
3. **Given** the arXiv PDF is over the 20MB limit or the download fails, **When** they choose Add, **Then** they see the same kind of message a failed upload shows, and no paper is added.

---

### User Story 2 - Add an open-access paper from its DOI (Priority: P1)

The researcher has a DOI: from a reference list, a journal page, or a citation manager. They paste it in any common form (`10.1038/s41586-021-03819-2`, `doi:10.…`, `https://doi.org/10.…`, `https://dx.doi.org/10.…`) into the same field and choose Add. If an open-access PDF of the paper exists, it's fetched and added to the project under its published title, exactly like an arXiv import.

**Why this priority**: Most published papers are cited by DOI, not by arXiv link. DOI import is the main new capability of this spec.

**Independent Test**: Paste the DOI of a known open-access paper. The paper appears under its published title and becomes ready. Paste an arXiv DOI (`10.48550/arXiv.1706.03762`); it's fetched from arXiv just like pasting the arXiv link.

**Acceptance Scenarios**:

1. **Given** a DOI for a paper with an open-access PDF, **When** the researcher pastes it and chooses Add, **Then** the paper is added under its published title and goes through processing → ready.
2. **Given** an arXiv-issued DOI (`10.48550/arXiv.…`), **When** they paste it, **Then** it's treated exactly as the matching arXiv ID (User Story 1).
3. **Given** a DOI whose published version has no open-access PDF but which is recorded as having an arXiv preprint, **When** they paste it, **Then** the arXiv preprint is fetched, and the researcher is told it's the preprint rather than the published version.

---

### User Story 3 - Understand why a DOI couldn't be imported (Priority: P1)

Many DOIs point to paywalled papers. When no open-access PDF can be found, the researcher gets a message saying so and what to do instead, not a generic failure.

**Why this priority**: Most failed DOI imports will be paywalls, not bugs. Without a clear message the feature looks broken exactly when it is working correctly.

**Independent Test**: Paste the DOI of a paywalled paper. The dialog explains that there's no open-access copy and suggests downloading the PDF from the publisher and uploading the file. Nothing is added to the project.

**Acceptance Scenarios**:

1. **Given** a DOI with no open-access PDF anywhere the system looks, **When** the researcher chooses Add, **Then** they're told no open-access copy was found and invited to upload the PDF themselves, and no paper is added.
2. **Given** text that is not a DOI or arXiv reference, or a well-formed DOI that doesn't exist, **When** they choose Add, **Then** they're told it wasn't recognized (or wasn't found), with an example of an accepted form.
3. **Given** the lookup or download fails for network reasons, **When** they choose Add, **Then** they're told the source couldn't be reached and can retry; the message is distinct from the "no open-access copy" case.
4. **Given** a location that claims to offer the PDF actually returns a web page (a login or cookie wall), **When** the import runs, **Then** it's treated as "no open-access copy" and nothing is added. A non-PDF is never ingested.

---

### Edge Cases

- What does the researcher see while a DOI import is running? The dialog's existing busy state ("Adding…") stays up while the system looks up the DOI and downloads the PDF, which can take several seconds. Once the paper is added, it shows the usual processing → ready progress.
- What happens when the same paper is imported twice into one project? The import stops before anything is downloaded. The researcher is told the paper is already in this project, with a way to open it (FR-011). Importing it into a *different* project works as usual, because projects are independent. Version suffixes are ignored: `1706.03762v2` and `1706.03762` are the same paper.
- What happens when a DOI resolved to an arXiv preprint, and the researcher later pastes that arXiv link (or the other way round)? It counts as the same paper: an imported paper matches on either identifier it's known by.
- What about papers added by uploading a file? They have no identifier, so they're never flagged as duplicates. Detecting duplicate uploads is out of scope.
- What happens when the published title can't be found but a PDF can? The paper is named after its DOI or arXiv ID, the same fallback arXiv uses today.
- What happens when a DOI names something that isn't a paper (a dataset or a book chapter with no PDF)? It's reported as "no open-access copy", like a paywalled paper.
- What happens when the PDF is over 20MB or 100 pages? The same limits and messages as a file upload apply.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The upload dialog MUST accept an arXiv link or ID, or a DOI, in its single link field, labelled so that both are discoverable (e.g. "arXiv link or DOI").
- **FR-002**: The system MUST recognize DOIs in the forms `10.<registrant>/<suffix>`, `doi:10.…`, and `https://doi.org/…` / `https://dx.doi.org/…` (case-insensitive prefix), and MUST treat arXiv-issued DOIs (`10.48550/arXiv.…`) as the matching arXiv ID. It SHOULD also take the DOI from a publisher's link that contains one, in its path (`onlinelibrary.wiley.com/doi/full/10.…`) or query (`?doi=10.…`), ignoring view suffixes such as `/full` or `.pdf` (follow-up, 2026-10-05). Such a link is only read for its DOI, never fetched (FR-004).
- **FR-003**: For a DOI, the system MUST look up the paper's metadata and try the openly available PDF locations it learns of. When the published version has none, it MUST fall back to the paper's arXiv preprint if one is recorded.
- **FR-004**: The system MUST NOT fetch the text the researcher pasted as a URL. It MAY only query the arXiv and DOI metadata services, and download from PDF locations those services return. Downloads MUST use https, MUST NOT reach loopback or private-network addresses (including after redirects), and MUST respect the existing 20MB limit while downloading.
- **FR-005**: The system MUST only ingest content that is actually a PDF. A web page returned in place of a PDF MUST be treated as "no open-access copy".
- **FR-006**: The system MUST NOT attempt to get past publisher access controls. It fetches only copies offered openly, with no credentials, cookies or institutional proxies.
- **FR-007**: A DOI-imported paper MUST be titled with its published title (the preprint's title, if the preprint was used), falling back to the DOI. It MUST then go through the same processing → ready ingestion as any upload.
- **FR-008**: Failures MUST be reported as distinct, actionable messages: not recognized, not found, no open-access copy (with a suggestion to upload the file), source unreachable, and too large. No paper is added in any failure case.
- **FR-009**: When a preprint was used in place of the published version (User Story 2, scenario 3), the researcher MUST be told so when the paper is added.
- **FR-010**: Lookups to the DOI metadata services MUST identify the app with the same kind of honest User-Agent arXiv requests already send. Unpaywall MUST be queried only when `UNPAYWALL_EMAIL` is set in `.env`, and MUST be skipped silently otherwise. No other email address (in particular, not the researcher's account email) may ever be sent.
- **FR-011**: The system MUST remember the arXiv ID and/or DOI of each imported paper. An import whose identifier matches a paper already in the same project MUST stop before downloading, and tell the researcher the paper is already there, with a way to open it. This applies to arXiv and DOI imports alike.

### Key Entities

- **Document**: gains two optional identifiers, the paper's arXiv ID (without its version) and its DOI (lower-cased). Either, both, or neither may be set: an uploaded file has neither, and a DOI that resolved to an arXiv preprint has both. These are used only for the duplicate check (FR-011). The title is still the only bibliographic field stored.
- **Import source** (not persisted): which service supplied the PDF, and whether it's the published version or a preprint. Used only for the message shown when the paper is added (FR-009).

## Success Criteria *(mandatory)*

- **SC-001**: A researcher can add an open-access paper to a project by pasting its DOI or arXiv reference, in one step with no manual download, and reach a readable paper in the viewer.
- **SC-002**: For a paywalled DOI, the researcher learns why the import failed and what to do next without leaving the dialog, and nothing half-added is left in the project.
- **SC-003**: Every failed import leaves the project unchanged, and every message tells the researcher what to do next.
- **SC-004**: No import ever issues a request to a URL the researcher typed, or to a private-network address.
- **SC-005**: Importing a paper that's already in the project never creates a second copy.

## Relation to the Original Plan

- The plan proposed a separate `POST /api/projects/{id}/papers/import` endpoint. arXiv import already lives on the upload endpoint's `url` field, so DOI import extends that same endpoint rather than adding a second way in. This is a planning detail to confirm in plan.md.
- The plan listed fetching authors and abstract. Deferred, as confirmed in Clarifications: nothing would use them today (Principle VII).
- Duplicate detection wasn't in the plan. It was added in Clarifications, and it also changes existing arXiv behavior.
