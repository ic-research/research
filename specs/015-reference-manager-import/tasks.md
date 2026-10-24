# Tasks: Import from Zotero and Mendeley

- [x] T001 Spec, clarifications (an export file and its PDFs; find an open copy, else list; folders as categories; notes and tags too) and plan. Checked first:
  - **Exports:**
    - Zotero writes BibTeX, RIS or Zotero RDF, with a `files/` folder when "Export Files" is ticked, and only RDF keeps collections.
    - Mendeley Reference Manager writes BibTeX, RIS or EndNote XML without PDFs.
  - **Reused:** `store_and_enqueue` already takes the details a paper needs, and spec 009's importer finds a PDF from a DOI or arXiv ID within 2 minutes.
  - **Unpaywall** isn't configured (`UNPAYWALL_EMAIL` unset), so DOI-only entries rely on Crossref's links and arXiv.
  - **Dependencies:** `lxml` is installed (through python-docx), and `bibtexparser` is not.
  - **Real data:** 2 papers, 4 projects, 1 category.

## Foundation

- [x] T002 Migration `0020` and models (data model in plan.md): `library_import` and `library_import_entry`, with their indexes. `bibtexparser>=1.4,<2` added to `pyproject.toml`.
  - **Image:** the api and worker images need rebuilding for the dependency. Ask the researcher before `docker compose build api worker`.
  - **Checks:**
    - the migration round-trips on a throwaway database, and `alembic check` is clean;
    - the fake session handles the new models;
    - `make_import(session, entries=…)` is added to the test factories.
  - **Done 2026-10-25.**
    - **`app/models/library_import.py`:** `LibraryImport` and `LibraryImportEntry`, as in plan.md's data model. `ImportFormat`, `ImportStatus`, `EntryPlan` and `EntryOutcome` are `StrEnum`s stored as strings, as `embedding_index.status` is.
    - **Delete rules:**
      - Deleting an import deletes its entries.
      - Deleting a paper clears `document_id`, so the report keeps the entry.
      - Deleting an entry clears `matches_entry_id` on the entries that pointed to it.
    - **Migration `0020`:** the two tables and the `(import_id, position)` and `(import_id, outcome)` indexes.
      - Round-tripped (upgrade, downgrade, upgrade) on a throwaway database, then dropped; `alembic check` is clean.
      - The three delete rules were checked with rows. Breaking each one in the migration made its check fail (3 of 3).
    - **`bibtexparser>=1.4,<2`** is in `pyproject.toml`, and 1.4.4 is installed in the local test environment. The api and worker images still need rebuilding for it, with the researcher's go-ahead, before the parser runs in the containers (T003 onwards).
    - **`make_import(session, entries)`** is in `tests/factories.py`. The fake session needs no change, since the new models have single UUID keys.
    - **Tests:** 2 in `tests/unit/test_import_models.py`.
    - **Suites:** backend 1060.

- [ ] T003 Reading exports (decision 1), in `app/imports/parse.py`, returning `ParsedEntry` lists for BibTeX, RIS and Zotero RDF.
  - **Fixtures** (`tests/fixtures/imports/`), written to the documented formats:
    - a Zotero BibTeX folder with `files/` (two PDFs, one entry with two attachments, one with a snapshot only);
    - Zotero RIS with `L1` paths;
    - Zotero RDF with nested collections three deep, HTML notes and tags;
    - Mendeley BibTeX and RIS with DOIs and arXiv IDs but no files;
    - a Latin-1 RIS;
    - a BibTeX file with one malformed entry.
  - **Unit tests:**
    - LaTeX accents and commands;
    - authors as people and organisations;
    - arXiv IDs from `eprint`, URLs and notes;
    - DOI normalisation;
    - the `file` field's forms;
    - collections, notes and tags;
    - the encoding fallback;
    - a malformed record kept as unreadable without stopping the rest.

## Import API (User Stories 1 to 4)

- [ ] T004 The summary (decisions 2, 3, 4 and 8): `POST /imports` with the export and the manifest.
  - **Paths:** matched to the manifest (relative, ignoring case, then a unique file name). Absolute paths match nothing.
  - **The plan:** `matches_library` (DOI, arXiv ID or SHA-256), `matches_entry`, `export_pdf`, `find_online` or `cannot_import`, each with its reason.
  - **Categories:** the planned ones (made or reused, ignoring case), with folded collections listed and the Tags category and its subcategories.
  - **`needed_files`:** the PDFs to upload.
  - **Refusals:** 422 for an unsupported format, more than 10,000 entries, a file over 25 MB, or one that can't be read.
  - **Contract tests:**
    - each plan, from a fixture;
    - duplicates against the library and within the file;
    - folding;
    - category reuse ignoring case;
    - the refusals;
    - nothing added to the library by a summary.
- [ ] T005 Files, start, cancel and reading (decision 8):
  - **`PUT /imports/{id}/files`:** accepts only a needed path, a PDF of at most 20 MB, and the manifest's SHA-256. The file is stored under the entry's ID.
  - **`POST /imports/{id}/start {unfiled_target}`:** 409 unless summarised. A needed file not uploaded falls back to `find_online`, or `not_imported`.
  - **`POST /imports/{id}/cancel`.**
  - **`GET /imports`** and **`GET /imports/{id}`:** counts by outcome, and entries with their outcomes.
  - **Contract tests:** each refusal, start and cancel, and the reads.
- [ ] T006 The import job (decisions 4 to 7), `run_import` on the arq worker:
  - **Adding:** export PDFs go through `store_and_enqueue` with the export's details. A free copy is found for `find_online` entries through spec 009's importer, with fetched details filling only gaps. Duplicates are checked again per entry.
  - **Filing:** categories are made or reused at the start; papers are filed into their collections, `unfiled_target` and Tags; matched papers are filed too.
  - **Notes:** appended under the source line, once per block.
  - **Resuming and cancelling:** resumed by `on_startup` with job ID `import:{id}`; cancelled before the next entry; the import's folder removed at the end.
  - **Integration tests** (network and ingestion queue faked):
    - a Zotero folder imported end to end;
    - Mendeley entries found online, or reported;
    - importing twice adds nothing (SC-001);
    - every entry has an outcome (SC-002);
    - collections filed (SC-003);
    - details kept (SC-005);
    - one failing entry doesn't stop the rest;
    - a resume after a simulated restart;
    - cancelling.

## Web (User Stories 1 to 4)

- [ ] T007 `/library/import` (decision 9). Use the `impeccable` workflow.
  - **Choosing:** a folder or a file. The export file is found in the folder, and the PDFs are hashed in the browser with progress.
  - **The summary:** counts, categories, folded collections, what can't be imported, how many papers will be processed, and the choice for entries without folders.
  - **Upload and start:** uploads with progress, saying the page must stay open, then start.
  - **Entry points:** in the library's Add paper dialog and the empty library.
  - **Playwright** in `library-import.spec.ts`, with a folder through `setInputFiles` and a mocked API.
- [ ] T008 Progress and the report:
  - **The library's strip:** progress, Cancel, Report, and the dismissible result.
  - **`/library/imports/{id}`:** not imported first, with reasons and DOI or arXiv links, then already in the library, then imported, as links.
  - **`/library/imports`:** past imports.
  - **Playwright** in `library-import.spec.ts`.

## Verification

- [ ] T009 Screenshot round: the import page (chosen, summarised, uploading), the strip (running and finished), and the report, in dark and light, at 1440 and 1024 px. One round of fixes.
- [ ] T010 Live, on a throwaway database, collection, queue and `/tmp` files, as in spec 014's T016.
  - **The export:** a small real Zotero export with files, and a Mendeley BibTeX or RIS, if the researcher can make them; otherwise the fixtures with real arXiv PDFs.
  - **Checks:** summary, upload, import, the report, a second import adding nothing, and categories, notes and tags.
  - **Suites:** the full backend, e2e and `tsc` suites.
