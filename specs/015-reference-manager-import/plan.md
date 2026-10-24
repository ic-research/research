# Implementation Plan: Import from Zotero and Mendeley

**Branch**: `015-reference-manager-import` | **Date**: 2026-10-25 | **Spec**: [spec.md](./spec.md)

## Summary

An import is a record of its own, with one row per entry in the export, so it can be summarised before anything changes, run in the background, resume after a restart, and leave a report.
- **Choosing:** the browser reads the chosen folder or file. It sends the export file and a manifest of the PDFs beside it (relative path, size and SHA-256, computed in the browser), never the whole folder.
- **Summarising:** the server parses the export (BibTeX, RIS or Zotero RDF) into entries and works out each one's outcome in advance:
  - a PDF in the export;
  - one to look for online;
  - already in the library (by DOI, arXiv ID or the PDF's fingerprint);
  - can't be imported, and why.

  It also plans the categories. It answers with that summary and the list of PDFs it needs.
- **Uploading:** the browser uploads only those PDFs, one at a time, then starts the import with the researcher's choice for entries without folders.
- **Importing:** an arq job works through the entries in order:
  - each paper is added through the existing `store_and_enqueue`, with the export's details;
  - a free copy is fetched for DOI or arXiv entries, as spec 009's link import does;
  - papers are filed into categories, their notes appended, and their tags filed.

  Each entry is committed as it's done, so a restart picks up from the first one still pending.
- **Web:** a `/library/import` page for choosing, the summary and the upload. A progress strip on the library while an import runs. A report page per import.

## Technical Context

**Language/Version**: Python 3.12 FastAPI with SQLAlchemy async and arq. TypeScript on Next.js 16, React 19 and Tailwind 3.4.

**Primary Dependencies**:
- **`bibtexparser>=2.1,<3`** (new): BibTeX parsing. It brings `pylatexenc`, which decodes LaTeX accents and commands. T003 first used 1.4, which parses with pyparsing at about 4 s per 1,000 entries (54 s for 10,000). 2.x, stable since September 2026, takes 0.4 s per 1,000, and reports entries it can't read rather than dropping them.
- **RIS:** read by a small parser of our own; the format is a tag per line.
- **Zotero RDF:** read with `lxml`, already installed through python-docx, with entity resolution and network access off.
- **Browser:** SHA-256 through Web Crypto (`crypto.subtle.digest`), and the folder picker (`<input webkitdirectory>`). No new web dependency.

**Storage**:
- **Migration `0020`:** the tables `library_import` and `library_import_entry`.
- **Files:** uploaded PDFs wait in `data/imports/{import_id}/{entry_id}.pdf` until processed. `store_and_enqueue` copies them to `data/documents/{id}/` as for any upload, and the import's folder is removed when it finishes or is cancelled.

**Testing**:
- **pytest:**
  - parser unit tests on recorded export fixtures (`tests/fixtures/imports/`), written to match Zotero's and Mendeley's documented output: a Zotero BibTeX folder with `files/`, Zotero RIS, Zotero RDF with collections, notes and tags, and Mendeley BibTeX and RIS without PDFs;
  - contract tests for the routes;
  - integration tests for the job, with the network and the ingestion queue faked;
  - the migration on a throwaway database.
- **Playwright:** `library-import.spec.ts` with a mocked API, and a folder chosen through `setInputFiles`.
- **Live (T010):** a small real export if the researcher can make one, through the real app on throwaway stores, as in spec 014's T016.

**Target Platform**: Desktop browsers. The folder picker works in Chrome, Edge, Firefox and Safari; a single export file works everywhere.

**Performance Goals**:
- A 1,000-entry export summarises in a couple of seconds.
- Uploads go one at a time, with progress.
- The job adds papers one at a time. Processing (embedding) runs as the ingestion queue already allows.

**Constraints**:
- An export file of at most 25 MB and 10,000 entries.
- Each PDF follows the library's limits: 20 MB and 100 pages.

## Data Model

### `library_import` (new)

`id`, `source_name` (the export file's name), `format` (`bibtex`, `ris` or `zotero_rdf`), `status` (`summarised`, `running`, `finished` or `cancelled`), `unfiled_target` (JSONB: `{"category_id"}`, `{"new_category": name}` or null, for entries without folders), `created_at`, `started_at`, `finished_at`. Counts come from the entries.

### `library_import_entry` (new)

- **Identity:** `id`, `import_id` (FK, cascade), `position` (order in the file), `key` (the BibTeX key, RIS ID or RDF resource).
- **Details read from the export:** `title`, `details` (JSONB: authors, year, venue, abstract, DOI, arXiv ID, URL).
- **PDF:** `pdf_path` (relative path in the export, or null), `pdf_sha256` (from the manifest).
- **Filing and notes:** `collections` (JSONB: each collection's path, as lists of names), `notes` (JSONB: plain-text notes), `tags` (JSONB).
- **Plan:** `plan` (`export_pdf`, `find_online`, `matches_library`, `matches_entry` or `cannot_import`), `plan_reason`, `matches_entry_id`.
- **Outcome:** `outcome` (`pending`, `imported`, `matched`, `not_imported` or `not_started`), `outcome_reason`, `document_id` (FK, set null), `finished_at`.

Indexes: `(import_id, position)`, and `(import_id, outcome)` for progress.

## Design Decisions

1. **Reading exports** (`app/imports/parse.py`), all into one `ParsedEntry`:
   - **Fields:** title, authors (family and given, or an organisation's name), year, venue (`journal`, `booktitle` or `JO`/`T2`), abstract, DOI (normalised as spec 014's PATCH does), arXiv ID (from `eprint` with `archivePrefix`, an `arxiv.org` URL, or `arXiv:` in the journal or note), URL, PDF paths, collections, notes and tags.
   - **BibTeX:** `bibtexparser` with Unicode conversion.
     - **`file`:** Zotero's `Full Text PDF:files/12/x.pdf:application/pdf` and plain paths, several separated by `;`.
     - **`keywords`:** the tags. **`groups`** (Better BibTeX) and `mendeley-groups`, where present: the collections.
     - **`note` and `annote`:** the notes.
   - **RIS:** records from `TY` to `ER`.
     - **Fields:** `AU`/`A1` authors, `PY`/`Y1`/`DA` year, `DO`, `UR`, `AB`/`N2` abstract.
     - **`L1` and `L4`:** PDF paths. **`KW`:** tags. **`N1`:** notes.
     - **Encoding:** UTF-8, falling back to Latin-1.
   - **Zotero RDF:** `bib:*` items; `z:Collection` and its `dcterms:hasPart` for the tree; `z:Attachment` with `rdf:resource` file paths (PDFs only); `bib:Memo` notes (HTML reduced to paragraphs); `dc:subject` tags.
   - **Malformed records** become entries planned `cannot_import`, with the reason. The rest of the file is read.
2. **Paths and the manifest:**
   - **Matching:** an entry's PDF path is matched to the manifest by its path relative to the chosen folder, ignoring case and `./`, then by file name if that's unique.
   - **Absolute paths** (Mendeley Desktop) and linked files match nothing, so the entry has no PDF.
   - **Safety:** paths are never used as server paths: an uploaded PDF is stored under the entry's ID.
3. **The plan, made at summary time** (FR-002), in order:
   - **`matches_library`:** a paper with the same DOI or arXiv ID, or the same SHA-256 as `content_sha256`, is already in the library.
   - **`matches_entry`:** an earlier entry in this import is the same paper, by identifier or file.
   - **`export_pdf`:** the PDF is in the manifest, and is no larger than 20 MB.
   - **`find_online`:** a DOI or arXiv ID.
   - **`cannot_import`:** none of these, with the reason: no PDF and no identifier, a file over 20 MB, or the record couldn't be read.

   It's checked again when each entry is processed, since the library can change in between.
4. **Categories** (FR-006):
   - **Paths:** each collection path becomes (first name, second name). Deeper names fold into the second, and the summary lists which collections were folded.
   - **Names:** matched to existing categories at the same level by `lower(name)`, as spec 014's indexes are. They're made when the import starts, not at summary time, and cut to 100 characters.
   - **Entries in no collection** take `unfiled_target`.
   - **Tags** (FR-008) go under a top-level **Tags** category, one subcategory per tag, matched ignoring case.
5. **Details** (FR-003):
   - **From the export:** `store_and_enqueue` gets the export's title, authors, year, venue, abstract, DOI and arXiv ID.
   - **Missing fields** are passed as unknown (None), so spec 011 and 014's lookups fill them.
   - **Found online:** the fetched paper's details fill only what the export lacked.
6. **Notes** (FR-007):
   - **Where they go:** each entry's notes are appended to the paper's own notes, after a line `From My Library.bib (imported 25 Oct 2026)`.
   - **No repeats:** an entry's notes are skipped when that exact block is already in the paper's notes, so importing the same export twice adds nothing (SC-001).
   - **HTML notes:** reduced to paragraphs and list items.
7. **The job** (`app/imports/job.py`, `run_import(import_id)` on the existing arq worker):
   - **Per entry:** it takes the pending entries in `position` order and commits each.
   - **Resuming** (FR-009): the worker's `on_startup` re-queues imports still `running`, with job ID `import:{id}`, so one is never queued twice. Since each entry is committed as it's done, a resumed import starts at the first pending one.
   - **Cancelling:** sets `status = cancelled`. The job checks before each entry and marks the rest `not_started`.
   - **Errors:** a failure on one entry records it as `not_imported` with the reason, and moves on.
   - **Finishing:** removes `data/imports/{id}/` and sets `finished_at`.
8. **API** (`app/api/imports.py`):
   - **`POST /imports`** (multipart: `export` and `manifest` JSON) parses the export, records the import and its planned entries, and returns `ImportRead`: counts, the planned categories, folded collections, entries that can't be imported, and `needed_files`.
     - **422 refusals:** `unsupported_format`, `too_many_entries`, `file_too_large` and `unreadable`.
   - **`PUT /imports/{id}/files`** (multipart: `path` and `file`) accepts only a needed path, at most 20 MB, a PDF, matching its manifest SHA-256.
   - **`POST /imports/{id}/start {unfiled_target}`:** 409 unless `summarised`. A needed file not yet uploaded turns that entry into `find_online` when it has an identifier, else `not_imported`.
   - **`POST /imports/{id}/cancel`.**
   - **`GET /imports`** (newest first, with counts) and **`GET /imports/{id}`** (the summary, counts by outcome, and entries with their outcomes and papers) serve progress and the report.
9. **Web** (refining the library's design, with the `impeccable` workflow):
   - **`/library/import`:** choose a folder (`webkitdirectory`) or an export file. The browser finds the export file, hashes the PDFs (with progress), and sends the manifest.
     - **Summary:** counts, categories to be made or reused, folded collections, what can't be imported, and how many papers will be processed (each embedded with the configured model).
     - **Entries without folders:** the choice (an existing category, a new one named after the file, or unfiled).
     - **Upload and start:** uploads with progress, then starts and returns to the library.
   - **The library:** a strip above the list while an import runs: "Importing from My Library.bib · 42 of 300", with Cancel and Report. When it finishes it shows the result, dismissible, with View report.
   - **`/library/imports/{id}`:** the report.
     - Not imported first, each with its reason and DOI or arXiv link; then already in the library; then imported, as links to the papers.
     - `/library/imports` lists past imports.
   - **Entry points:** "Import from Zotero or Mendeley…" in the library's Add paper dialog and in the empty library.

## Constitution Check

- **II. Human stays the editor of record:** nothing is generated. The export's own details come first, and every field stays editable.
- **III. Provider-agnostic AI:** unchanged. Papers are processed through the active embedding index.
- **VI. Test the contract:** parsing is tested on recorded exports, the plan and outcomes at the API, and resuming and cancelling in the job.
- **VII. Simplicity:**
  - one new dependency, for BibTeX, which isn't safe to parse by hand;
  - no account connections;
  - the existing upload and link pipeline does the adding.

## Project Structure

```
apps/api/
  pyproject.toml                          # bibtexparser
  alembic/versions/0020_library_imports.py
  app/models/library_import.py            # library_import, library_import_entry
  app/imports/parse.py                    # BibTeX, RIS, Zotero RDF → ParsedEntry
  app/imports/plan.py                     # matching, plans, categories to make
  app/imports/job.py                      # run_import; on_startup resume
  app/api/imports.py                      # the routes
  app/ingestion/job.py                    # WorkerSettings: run_import, on_startup
  tests/fixtures/imports/                 # recorded exports
  tests/unit/test_import_parse.py, tests/contract/test_imports_api.py, tests/integration/test_import_job.py
apps/web/
  app/library/import/page.tsx, app/library/imports/page.tsx, app/library/imports/[id]/page.tsx
  components/library/import/ImportChooser.tsx, ImportSummary.tsx, ImportProgressStrip.tsx, ImportReport.tsx
  lib/imports.ts                          # manifest, hashing, upload queue
  components/library/LibraryView.tsx, UploadDialog.tsx   # strip and entry points
  tests/e2e/library-import.spec.ts, importMocks.ts
```

## Complexity Tracking

- **A new dependency (`bibtexparser`).** BibTeX's nesting, string macros and LaTeX escapes make a hand-written parser a long-tail bug source. RIS and RDF don't need one.
- **Uploading only the needed PDFs, after hashing in the browser,** rather than uploading the folder. A Zotero folder holds snapshots and other files, and papers already in the library needn't travel. The hash makes the fingerprint duplicate check possible before upload.

## Risks

- **The image needs rebuilding** for `bibtexparser`. T002 adds it, and the researcher's go-ahead is needed before `docker compose build api worker`.
- **Formats vary.** BibTeX `file` fields and RIS attachment tags differ between Zotero, Better BibTeX and Mendeley versions. The fixtures cover the documented forms, and T010 tries a real export if one is available. Unknown forms leave the entry without a PDF, reported, rather than failing the import.
- **Cost and time:** a large library is many embedding calls, and the summary says how many papers will be processed. Finding a copy online can take up to the existing 2 minutes per entry (spec 009's limit), so an import of many DOI-only entries is slow.
- **Unpaywall isn't configured,** so DOI-only entries rely on Crossref's links and arXiv. The report's "no open copy found" reasons make that visible.
- **The upload needs the page open.** The files are on the researcher's computer, so the page must stay open while they upload; the dialog says so. Processing then runs without it.
