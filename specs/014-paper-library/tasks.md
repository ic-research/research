# Tasks: Paper Library

- [x] T001 Spec, clarifications (one library that projects use; two-level categories, several per paper; a details, notes and highlights panel) and plan. Checked first:
  - **The core lookup:** `documents_for_project()` is the lookup almost every project route uses.
  - **Direct reads:** a dozen direct `document.project_id` reads (schemas, notes quoting, the desk, the ingestion payload, rebuild, search grouping, and two web redirects).
  - **Project deletion:** deleting a project deletes its papers.
  - **Duplicates:** the duplicate check covers one project.
  - **Metadata:** the arXiv Atom parser keeps the title, authors and year but not the abstract or venue.
  - **Viewer:** `PdfViewer` can jump to a page but not to a highlight.
  - **Real data:** 2 projects, 1 paper, no duplicates.

## Foundation

- [x] T002 Migration `0017` and models (data model in plan.md):
  - the `project_paper`, `category`, `paper_category` and `paper_note` tables;
  - the `document` columns `venue`, `abstract` and `content_sha256`, with the hash backfilled from original files where present;
  - a membership for every existing paper; dropping `document.project_id`;
  - a downgrade that restores it from the earliest membership.
  - **Models and fakes:** `make_document(session, project)` creates the membership. The fake session supports the new composite keys.
  - **Checks:**
    - a round trip on a throwaway database;
    - `alembic check` clean;
    - the partial unique indexes refusing duplicate sibling names;
    - the migration on a throwaway copy of the real database (`pg_dump`), with the CAT-Q paper a member of its project and its highlights and article citations intact.
  - **Done 2026-10-23.**
    - **One change from the plan:** `0017` keeps `document.project_id`. Dropping it here would break its dozen readers until T003 moves them, and every commit in between would fail the test gate. A `0018` in T003 drops it once nothing reads it. The end state is the same.
    - **Models:**
      - `ProjectPaper` (the project and paper pair, `added_at`);
      - `Category` (a self-referencing `parent_id` with cascade, and two partial unique indexes on `lower(name)`: one for top-level categories, one per parent);
      - `PaperCategory`, `PaperNote`;
      - `Document.venue`, `.abstract` and `.content_sha256` (indexed).
    - **Migration `0017`:**
      - each existing paper becomes a member of its project, dated `created_at`;
      - `content_sha256` is hashed from `data/documents/{id}/original.*` where the file exists (relative to where alembic runs, as the app stores files);
      - the downgrade drops what it added.
    - **Factory:** `make_document()` creates the membership, so tests keep their shape. The fake session already keys composite primary keys (spec 013).
    - **Throwaway database:** upgrade, downgrade and upgrade again succeeded, and `alembic check` found no difference (functional indexes included). "Quantization" and "quantization" were refused at the top level, "Ternary" and "TERNARY" were refused under one parent, and "Ternary" was allowed at the top level. Dropped afterwards.
    - **Copy of the real database** (`pg_dump` into a scratch database): `0016` → `0017`.
      - The CAT-Q paper is a member of the CAT-Q project, dated when it was added (`added_at = created_at`), and its fingerprint was computed from its file (64 hex characters).
      - Papers, highlights (0), chat turns and articles are unchanged, and the article still cites the paper.
      - The copy was dropped. The real database is still at `0016`.
    - **Suite:** 983 passed.
- [x] T003 Memberships everywhere (FR-004, FR-005, FR-006; decisions 1, 2 and 4):
  - **Lookups:** `documents_for_project` via `project_paper`, plus `projects_for_document`, `add_to_project` and `remove_from_project`.
  - **Schemas:** `project_ids` in place of `project_id`.
  - **Callers:** notes quoting checks membership; the desk counts through memberships; ingestion and rebuild stop writing the `project_id` payload.
  - **Deleting:** `DELETE /projects/{pid}/papers/{id}` removes the membership. `DELETE /documents/{id}` deletes everywhere. Deleting a project keeps its papers.
  - **Tests:** the existing suite updated to memberships. New contract tests: remove keeps the paper; delete everywhere; project deletion keeps papers; Chat readiness and citations through memberships.
  - **Done 2026-10-23.**
    - **Migration `0018`:** drops `document.project_id` (index, foreign key, column). The downgrade restores it, nullable, from each paper's oldest membership.
    - **Lookups:**
      - `documents_for_project` reads `project_paper`.
      - New: `project_ids_for`, `project_ids_by_document` (one query, for lists), `is_in_project`, and `add_to_project`/`remove_from_project` (idempotent, not committed).
    - **Readers moved:**
      - `DocumentSummary` and `DocumentDetail` carry `project_ids` (oldest first);
      - an upload in a project adds the paper's membership;
      - notes quoting checks membership;
      - the desk total counts each library paper once (per-project counts through memberships);
      - ingestion and rebuild no longer write the Qdrant `project_id` payload (nothing read it);
      - search groups papers and passages by the paper's first project for now (T004 replaces this with the Library group);
      - the web types use `project_ids`, and the old `/documents/{id}` links go to the first project (T012 points them at the library).
    - **Deleting:**
      - `DELETE /projects/{pid}/papers/{id}` removes only that membership (404 when the paper isn't in the project).
      - `DELETE /documents/{id}` also removes memberships, category links and the paper's note. The database cascades these, and they're listed so every session sees them go.
      - Deleting a project removes its memberships and keeps its papers and their vectors.
    - **Tests:**
      - the fixtures and the ingestion race tests are updated (project deletion now removes no vectors);
      - `tests/factories.project_id_of()` replaces `document.project_id` in tests;
      - 11 new contract tests in `test_project_papers_api.py`: removing keeps the paper everywhere else and leaves the project's other papers; delete everywhere; project deletion keeping papers; `project_ids`; Chat ready via membership only; quoting needing membership; a citation reading as removed once its paper leaves the project; the desk counting once; vectors without a project.
    - **Mutation checks:** 8 rules, all caught (a project listing every paper, removal taking the project's other papers, project deletion deleting papers, deletion leaving links, quoting from any paper, the desk counting per project, the detail without projects, an upload without membership). "Removal takes the others" was missed until the two-paper test was added.
    - **Database checks:**
      - `0018` round-tripped on a throwaway database, with `alembic check` clean;
      - on a fresh copy of the real database, `0017` → `0018`: the column is gone, CAT-Q's paper is still a member of CAT-Q, and counts are unchanged. The copy was dropped.
    - **Suites:** backend 994, e2e 176/176, and `tsc` clean.
- [x] T004 Search's Library group (decision 5): papers and passages appear once, in a group with `project: null`. Projects' groups keep projects, notes and drafts. Tests in the search suites are updated and extended: a paper in two projects appears once, and a paper in no project is found.
  - **Done 2026-10-23.**
    - **Search rules:**
      - Paper word matches have no project and are capped library-wide (`PAPERS_SHOWN` = 5, the rest counted in `more_papers`).
      - Passages no longer carry a project.
      - `group_results` builds the projects' groups from project, note and draft matches, and one Library group (`project: null`) from papers then passages (best first), ranked on the same scale as before.
    - **Web:**
      - The search box shows the group as "Library", linking to `/library`, with "+N more papers in your library".
      - Papers open `/library/{id}`, and passages open `/library/{id}?page=` (or `section=`).
      - Until T012 builds that screen, `/library/[id]` is a placeholder that opens the paper's first project at the page asked for (inside a Suspense boundary, as `useSearchParams` needs).
    - **Tests:**
      - backend: the words and grouping tests are rewritten for the Library group, adding a paper in two projects found once and one in no project found, the cap being library-wide, and passages alone ranking the Library group after projects' word matches;
      - e2e: the search mocks now use the Library group, and the paper mocks carry `project_ids`.
    - **Mutation checks:** 4 rules, all caught (passages dropped, the Library group always last, its "more papers" lost, the cap ignored).
    - **Found:** applying `0018` broke the running api (still on pre-T003 code, reading `document.project_id`): `/api/desk` returned 500 until the api and worker were restarted onto the new code. Migrations that remove a column have to go together with the restart.
    - **Suites:** backend 996 passed, e2e 175/176. The one failure, `upload-dialog.spec`, runs against the live api and failed because of that 500.

## Library API (User Story 1)

- [ ] T005 `GET /library` (decision 7) and adding without a project (decision 3):
  - `POST /library/papers` (file or URL);
  - `ingest_upload(project | None)`;
  - the library-wide duplicate check by arXiv ID, DOI and `content_sha256`: 409 `already_in_library` from the library, and from a project the existing paper is added (200, with a note);
  - `POST /documents/{id}/retry` for a failed paper, from its stored file.
  - **Contract tests:** each kind of duplicate from both places; an identical file under another name; retry.
- [ ] T006 Details (decision 6, FR-012):
  - arXiv `<summary>` and `<arxiv:journal_ref>`, and Crossref `container-title` and `abstract` (JATS stripped), stored on import and by spec 011's retry where empty;
  - `GET /documents/{id}` returns every detail, plus categories and projects;
  - `PATCH /documents/{id}` accepts title, authors, year, venue, abstract, DOI and arXiv ID (validated with spec 009's parsers).
  - **Tests:** recorded Atom and Crossref fixtures, plus contract tests for the PATCH rules.

## Categories, projects and notes API (User Stories 2, 3 and 5)

- [ ] T007 Categories (FR-007 to FR-009, decision 8):
  - create (optional parent, which must be top-level), rename and delete (cascading subcategories, papers untouched);
  - case-insensitive sibling uniqueness answered as 422 rather than a database error;
  - `PUT /documents/{id}/categories` and `POST /categories/{id}/papers`;
  - counts that include subcategories once.
  - **Tests:** contract tests for depth, uniqueness, deletes, counts and "Unfiled".
- [ ] T008 Adding library papers to a project: `POST /projects/{pid}/papers {document_ids}`, which is idempotent, needs no ingestion, and leaves ready papers ready at once. Tests cover adding, re-adding, and adding an unknown paper.
- [ ] T009 Paper notes: `GET` and `PUT /documents/{id}/note`, autosaved, deleted with the paper. Contract tests.

## Web (User Stories 1 to 5)

- [ ] T010 Sidebar **Library**, and the `/library` page (User Story 1). Use the `impeccable` workflow.
  - **Header:** a search field (title, authors, venue), a sort select (added, title, year, last opened) and **Add paper** (`UploadDialog` without a project, with the duplicate message linking to the paper).
  - **Rows:** title, then authors, year and venue, then state (processing, ready, or failed with Retry), with `content-visibility: auto`.
  - **Empty library:** what the library is, and the ways to add a paper.
  - **Row menu:** Delete, naming the projects that use the paper.
  - **Playwright** in `library.spec.ts`.
- [ ] T011 The category column (User Story 3):
  - All papers, Unfiled, the tree with counts, "New category" and "New subcategory";
  - rename and delete on hover (deleting a category with subcategories is confirmed);
  - the row menu's Categories… (a checklist of the tree);
  - row checkboxes, and drag onto a category (one paper or the selection).
  - **Playwright** in `library-categories.spec.ts`.
- [ ] T012 The paper screen `/library/[id]` (User Story 4):
  - the viewer (no Ask) and a side panel that collapses, remembered;
  - Details with inline autosaved fields, DOI and arXiv links, category chips with Add, and projects as links with Add to project;
  - a processing or failed state;
  - `/documents/{id}` redirects.
  - **Playwright** in `paper-screen.spec.ts`.
- [ ] T013 Notes and Highlights tabs (User Story 5):
  - paper notes, autosaved;
  - highlights listed in page order, each focusing in the viewer (`PdfViewer` `focusHighlight`);
  - an empty state;
  - the same highlights as in the paper's projects.
  - **Playwright** in `paper-screen.spec.ts`.
- [ ] T014 Projects (User Story 2):
  - the Add paper dialog's **From your library** tab (search, and a checklist of papers not in the project);
  - a paper pill's **Remove from project** and **Delete from library…**;
  - the project-delete confirmation saying its papers stay in the library;
  - search's Library group, opening `/library/{id}` at a passage's page.
  - **Playwright** in `project-papers.spec.ts`, with existing specs updated.

## Verification

- [ ] T015 Screenshot round across the new screens: the library (empty, many papers, a category chosen), the category menus, and the paper screen (each tab, the panel collapsed), in dark and light, at 1440 and 1024 px. One round of fixes.
- [ ] T016 Live, on a throwaway database through the real app, from a temporary working directory (nothing written to `apps/api/data`).
  - **Library and categories:** import an arXiv paper into the library; file it under a subcategory and a second category.
  - **Projects:** add it to two projects (it's indexed once); ask about it in one project's Chat; remove it from one project; delete a project (the paper stays); then delete the paper (it's gone everywhere).
  - **Real data:** apply `0017` to the real database only after T002's copy check, and with the researcher's go-ahead.
  - **Suites:** the full backend, e2e and `tsc` suites.
