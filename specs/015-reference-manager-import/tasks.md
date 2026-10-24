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

- [x] T003 Reading exports (decision 1), in `app/imports/parse.py`, returning `ParsedEntry` lists for BibTeX, RIS and Zotero RDF.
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
  - **Done 2026-10-25.** `app/imports/parse.py`: `parse_export(name, data)` picks the format by extension, then by content, and refuses anything else (`UnsupportedFormat`). It returns `ParsedEntry` values with the problem set on any record that can't be read.
    - **BibTeX** (bibtexparser 2.1):
      - Authors are split at brace depth zero before decoding, so `{World Health Organization}` stays an organisation; "Last, First" and "First Last" are both read.
      - LaTeX is decoded with `pylatexenc`, only where there's a command.
      - `file` covers Zotero's `description:path:mime`, Mendeley Desktop's `:path:pdf`, plain paths, escaped `C\:` and `;`-separated lists, keeping only PDFs.
      - arXiv IDs come from Mendeley's `arxivId`, `eprint`, arXiv URLs and DOIs, and "arXiv:" in notes. A venue of "arXiv preprint…" counts as none.
      - Collections come from `mendeley-groups` and `groups`; tags from `keywords`; notes from `note` and `annote`.
      - A repeated key is a second entry, read in full; an entry that doesn't parse is kept as unreadable.
    - **RIS:**
      - records `TY` to `ER`, with wrapped lines continuing their value;
      - `L1` and `L4` paths (`file://` stripped), `KW` tags, `N1` notes;
      - a record with no `ER` or no title is kept with its problem;
      - UTF-8, falling back to Latin-1.
    - **Zotero RDF** (lxml, entities not expanded, no network):
      - items by `z:itemType`, excluding attachments and notes;
      - PDF attachments only;
      - `bib:Memo` notes as paragraphs;
      - plain and automatic tags;
      - the journal inline or by reference;
      - DOIs written as `DOI …`;
      - collections as full paths through nested `z:Collection`s, folded later by the plan.
    - **Notes** are plain paragraphs, with list items kept a line each. Zotero's bookkeeping lines are dropped: "arXiv:… [cs]", "Citation Key:", "Publisher:" and the like.
    - **Fixtures** (`tests/fixtures/imports/`):
      - `zotero.bib` (two PDFs on one entry, a snapshot-only entry, an organisation, `@online`, a broken entry);
      - `zotero.ris`; `zotero.rdf` (collections three deep, an HTML note, tags);
      - `mendeley.bib` (one entry with only `arxivId`), `mendeley-desktop.bib` and `mendeley.ris`;
      - `latin1.ris`.
    - **Speed:** bibtexparser 1.4's pyparsing took about 4 s per 1,000 entries (54 s for 10,000), too slow for the summary. 2.1 (2.x has been stable since September 2026; plan.md updated) takes 0.38 s per 1,000 and 4.1 s per 10,000. RDF takes 2.0 s and RIS 0.5 s at 10,000.
    - **Tests:** 30 in `tests/unit/test_import_parse.py`.
    - **Mutation checks:** 16, all caught (two after strengthening tests: an entry with only `arxivId`, and a repeated entry's authors): LaTeX, organisations, a snapshot as PDF, a broken entry dropped, a repeated key's braces, a repeated key dropped, `arxivId`, the RDF DOI prefix, bookkeeping notes, wrapped RIS lines, Latin-1, collection paths, HTML notes, XML entities, an arXiv preprint as venue, and a RIS record without `ER`.
    - **Suites:** backend 1090.
    - **The images** have bibtexparser 1.4.4. Nothing in the app loads the parser until T004's routes, but they need rebuilding before then.

## Import API (User Stories 1 to 4)

- [x] T004 The summary (decisions 2, 3, 4 and 8): `POST /imports` with the export and the manifest.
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
  - **Done 2026-10-25.**
    - **`app/imports/plan.py`** (pure, given the library's papers and categories as values):
      - **`FileMatcher`:** an entry's path is matched relative to the chosen folder, or to any folder inside it, since the browser names the chosen folder too. Failing that, by a unique file name.
        - **Changed from plan.md decision 2,** which matched absolute paths to nothing: the file-name fallback applies to them too. Choosing your old "Mendeley Desktop" folder then finds its PDFs, and a name shared by two files is never guessed.
      - **Supplements:** the first PDF that isn't a supplement is used.
      - **Plans:**
        - `matches_library`: by DOI, then arXiv ID, then the SHA-256 against `content_sha256`, naming the paper.
        - `matches_entry`: an earlier entry with the same DOI, arXiv ID or file.
        - `export_pdf`.
        - `cannot_import` for a PDF over 20 MB.
        - `find_online`, saying whether the PDF was missing from the chosen files or absent from the export.
        - `cannot_import` with no PDF and no identifier.
      - **`plan_categories`:** collections are folded to (category, subcategory), deeper paths listed as folded. Existing categories are reused by name ignoring case, at the same level, under their own spelling. Tags become subcategories of Tags. Names are cut to 100 characters. Paper counts take in subcategories once.
    - **`POST /imports`** (`app/api/imports.py`):
      - **Input:** multipart `export` and `manifest` (JSON `[{path, size, sha256}]`).
      - **Refusals (422):** `file_too_large` (over 25 MB), `invalid_manifest`, `unsupported_format`, `unreadable` (a new `UnreadableExport`, for RDF that doesn't parse), `no_entries`, `too_many_entries` (over 10,000).
      - **Stores** the import (`summarised`) and every entry: details as read, the matched file's path and SHA-256, collections, notes, tags, the plan and its reason, `matches_entry_id`, and the matched paper's `document_id`. All outcomes start `pending`.
      - **Answers with `ImportSummaryRead`:** counts by plan, `to_process`, the categories (made or reused, with paper counts), folded collections, `has_folders`, `unfiled_entries`, what can't be imported and why, and `needed_files`. `summary()` rebuilds it from the stored entries, for T005's reads.
    - **Tests:** 15 in `tests/contract/test_imports_api.py`:
      - a Zotero folder planned entry by entry (PDFs inside the named folder, the supplement passed over, unfiled count), and the reasons;
      - a summary adds nothing to the library;
      - Mendeley entries and missing PDFs;
      - absolute paths by unique name only, and same-named files told apart by folder;
      - a PDF over 20 MB;
      - library duplicates by arXiv ID and by file; duplicates within one export;
      - categories (folding, reuse ignoring case, counts, tags); an export without folders;
      - the refusals and limits.

      The RDF fixture's unfiled item gained a DOI so it's importable.
    - **Throwaway Postgres** (then dropped):
      - the Zotero BibTeX and RDF fixtures summarised as in the tests;
      - a 10,000-entry BibTeX export summarised in 6.3 s;
      - 10,009 entries stored, no paper added, and details round-tripping as JSON.
    - **Mutation checks:** 15 of 16 caught (two after adding the same-named files and the unfiled count):
      - paths inside the folder, the file-name fallback, a guessed ambiguous name, the supplement;
      - arXiv and file duplicates, repeats within an export;
      - the size limit, finding online;
      - folding to the second level, reusing categories, counts in the parent, tags under Tags;
      - the entry limit, unfiled counting importable entries only.

      The one not caught, "matched papers' files asked for", is equivalent: the plan already drops the PDF of any entry that isn't `export_pdf`, so the route's filter is a second guard.
    - **Suites:** backend 1105.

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
