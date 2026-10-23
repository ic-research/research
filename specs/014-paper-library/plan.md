# Implementation Plan: Paper Library

**Branch**: `014-paper-library` | **Date**: 2026-10-23 | **Spec**: [spec.md](./spec.md)

## Summary

A paper stops belonging to one project.
- **Memberships:** `document.project_id` becomes a `project_paper` membership table. `documents_for_project()`, which nearly every project route already goes through, reads memberships instead. The dozen places that read `document.project_id` directly move to memberships, or to the library.
- **Categories:** a self-referencing `category` table, two levels deep, enforced in the API. Papers join categories through `paper_category`.
- **Notes:** each paper has its own note in `paper_note`.
- **New details:** venue, abstract and a content fingerprint, the last for a library-wide duplicate check.
- **Web:** a Library page (category column and paper list) and a paper screen at `/library/{id}` (the existing viewer and a side panel), both outside projects. Projects gain "From your library" and "Remove from project".

## Technical Context

**Language/Version**: Python 3.12 FastAPI with SQLAlchemy async and arq. TypeScript on Next.js 16, React 19 and Tailwind 3.4.

**Primary Dependencies**: None new.

**Storage**:
- **Migration `0017`**, with `0018` in T003 dropping `document.project_id` once nothing reads it:
  - three tables: `project_paper`, `category`, `paper_category`;
  - `paper_note`;
  - three `document` columns;
  - the `project_paper` backfill;
  - dropping `document.project_id`.
- **Unchanged:** files stay where they are (`data/documents/{id}/original.*`), and the Qdrant collections stay as they are.

**Testing**:
- **pytest:** contract tests for the new and changed routes, using the fake session, which needs a composite-key-aware `rows_for` and many-to-many lookups. Plus the migration on a throwaway copy of the real database.
- **Playwright** with a mocked API, for the Library page, the paper screen and the project changes.
- **Live:** the real app on a throwaway database (T016).

## Data Model

### `project_paper` (new)

`project_id` (FK project, `ON DELETE CASCADE`), `document_id` (FK document, `ON DELETE CASCADE`), `added_at`. The primary key is the pair.

The migration inserts one row per existing document from its `project_id` (dated `document.created_at`), then drops the column and its index. Downgrade re-adds `project_id`, nullable, filled from each paper's earliest membership.

### `category` (new)

`id`, `name`, `parent_id` (FK category, `ON DELETE CASCADE`, NULL for a top-level category), `created_at`.
- **Names** are unique ignoring case among siblings, with two partial unique indexes: `lower(name)` where `parent_id IS NULL`, and `(parent_id, lower(name))` where it isn't.
- **Depth** is checked by the API: a parent must itself be top-level (FR-007). A cascade on the parent removes its subcategories.

### `paper_category` (new)

`document_id` (FK, cascade) and `category_id` (FK, cascade). The primary key is the pair.

### `paper_note` (new)

`document_id` (primary key, FK cascade), `content` (Text), `updated_at`. One row per paper, created on first write.

### `document` (changed)

- **New columns:** `venue` (String, null), `abstract` (Text, null), and `content_sha256` (String, null, indexed). The migration backfills `content_sha256` from the original files it can find, and leaves it null for the rest.
- **Removed:** `project_id`.

## Design Decisions

1. **Membership is the one lookup.**
   - `documents_for_project(session, project_id)` reads `project_paper`, then the documents. Every route already using it (chat readiness, articles, citations, details lookups) keeps working unchanged.
   - New helpers: `projects_for_document()`, `add_to_project()` (idempotent) and `remove_from_project()`.
   - Like the existing lookups, they filter in Python (the test session ignores `WHERE`). The fake session's `rows_for` already does that.
2. **The direct `document.project_id` reads move to the library:**
   - The `DocumentSummary` and `DocumentDetail` schemas replace `project_id` with `project_ids`.
   - Notes quoting (`notes.py`) checks membership.
   - Ingestion and rebuild stop writing the Qdrant `project_id` payload. Nothing reads it: retrieval filters by `document_id`. Existing points keep the field, unused.
   - The desk counts papers per project through memberships.
   - `/documents/{id}` and `/documents/{id}/write` (old links) redirect to `/library/{id}`.
3. **Adding a paper** (FR-002, FR-003): `ingest_upload(session, project | None, file, url)`. The existing import pipeline is unchanged except for two things:
   - **Duplicates:** `find_duplicate()` searches the whole library by arXiv ID, DOI and `content_sha256`, the last computed from the bytes before storing.
     - From the library, a duplicate answers 409 `already_in_library` with the paper.
     - From a project, the existing paper is added to the project, and the answer is 200 with a note ("was already in your library").
   - **Membership:** a paper added in a project gets a membership. One added in the library gets none.
4. **Deleting** (FR-005):
   - **From a project** (`DELETE /projects/{pid}/papers/{id}`): removes the membership only.
   - **From the library** (`DELETE /documents/{id}`): deletes as `delete_document_tree` does today, plus memberships, categories and its note, all by cascade.
   - **A project:** its memberships go by cascade, and its papers stay. The project-delete confirmation copy changes to say so.
   - **Chat turns** focused on a paper removed from the project keep their text, as today.
5. **Search** (spec 010, adjusted): paper and passage results form one **Library** group (`project: null`), listing each paper once, opened on its library screen (at the passage's page). Project groups keep projects, notes and drafts. The spec's edge case is updated to match.
6. **Details** (FR-012):
   - **arXiv:** the Atom parser gains `<summary>` (abstract) and `<arxiv:journal_ref>` (venue).
   - **Crossref:** the lookup gains `container-title` (venue) and `abstract`, with JATS tags stripped.
   - **Saving:** both are stored on import and by the spec 011 retry, where empty. `PATCH /documents/{id}` accepts title, authors, year, venue, abstract, DOI and arXiv ID. A DOI or arXiv ID is normalised and validated with spec 009's parsers.
7. **The library list** is `GET /library`: every paper as a light row (id, title, authors, year, venue, state and error, categories, projects, created and last opened, pages) plus the category tree with counts. It's filtered, sorted and searched in the browser. A few thousand rows are a few hundred KB, and the list renders with `content-visibility: auto` rows (SC-005).
8. **Categories API:**
   - `POST /categories {name, parent_id?}`, `PATCH /categories/{id} {name}` and `DELETE /categories/{id}`;
   - `PUT /documents/{id}/categories {category_ids}`, which sets a paper's categories;
   - `POST /categories/{id}/papers {document_ids}`, which adds, for drag-and-drop.
   - **Counts:** a category's count includes its subcategories' papers, each once.
9. **Paper notes:** `GET` and `PUT /documents/{id}/note`, with last-write-wins autosave as project notes do (spec 003, debounced in the client).
10. **Highlights:** the existing `GET /documents/{id}/highlights`. The Highlights tab lists them by page and box position. `PdfViewer` gains `focusHighlight?: {id, request}`, which jumps to its page and pulses that highlight, extending the existing `initialPage`/`jumpRequest`.
11. **Pages and components** (web), refining the incumbent design system and following the `impeccable` workflow (read the screens, then batched screenshot rounds):
    - **Sidebar:** a **Library** item under Home.
    - **`/library`:**
      - The header is the title, a search field, a sort select and **Add paper** (the existing `UploadDialog` with no project).
      - A category column: All papers, Unfiled, the categories with their subcategories, counts, and "New category". Hover shows rename and delete, plus "New subcategory" on top-level rows.
      - The list rows show title, then authors, year and venue, category chips, and the state. Hover shows a checkbox (for selection and drag) and a ⋯ menu: Categories…, Add to project…, Delete…. Rows can be dragged onto a category.
    - **`/library/[id]`:**
      - The header is ← Library and the title.
      - `PdfViewer`, with `askEnabled` off (no Chat here).
      - A side panel with tabs Details, Notes and Highlights. It collapses, remembered per browser.
      - Details edit inline, saving on blur, with categories as removable chips plus "Add", and projects as links plus "Add to project".
    - **Projects:**
      - The Read screen's **Add paper** dialog gains a **From your library** tab: a search field and a checklist of papers not in the project.
      - A paper pill's menu gets **Remove from project** (the default) and **Delete from library…**.

## Constitution Check

- **II. Human stays the editor of record:** nothing here is generated. Details are looked up only where empty, and every field is editable.
- **III. Provider-agnostic AI:** unchanged. Indexing still goes through the active embedding index (spec 013).
- **VI. Test the contract:** the memberships, categories and duplicate rules are deterministic and tested at the API, and the migration on a copy of real data.
- **VII. Simplicity:**
  - no tags or smart collections;
  - two levels only;
  - client-side filtering instead of a search service;
  - no new dependency.

## Project Structure

```
apps/api/
  alembic/versions/0017_paper_library.py
  app/models/project_paper.py, category.py, paper_note.py   # new
  app/models/document.py                  # venue, abstract, content_sha256; no project_id
  app/api/lookups.py                      # documents_for_project via memberships; helpers
  app/api/library.py                      # GET /library, POST /library/papers
  app/api/categories.py                   # category CRUD and assignment
  app/api/documents.py                    # ingest_upload(project | None), duplicates, PATCH details, note, retry
  app/api/projects.py                     # add from library, remove from project, delete keeps papers
  app/api/notes.py, desk.py               # membership checks and counts
  app/ingestion/arxiv.py, doi.py, importer.py   # abstract and venue
  app/ingestion/job.py, rebuild.py, embed.py    # no project payload
  app/search/words.py, results.py, meaning.py   # the Library group
  tests/contract/test_library_api.py, test_categories_api.py, test_project_papers_api.py
apps/web/
  components/layout/Sidebar.tsx           # Library
  app/library/page.tsx, app/library/[id]/page.tsx
  components/library/LibraryView.tsx, CategoryColumn.tsx, PaperRow.tsx, PaperMenu.tsx
  components/library/PaperScreen.tsx, PaperPanel.tsx, DetailsTab.tsx, PaperNotes.tsx, HighlightsTab.tsx
  components/library/UploadDialog.tsx     # project optional; From your library tab
  components/research/ResearchWorkspace.tsx, components/library/DocumentMenu.tsx  # remove vs delete
  components/viewer/PdfViewer.tsx         # focusHighlight
  components/search/*                     # the Library group
  app/documents/[id]/... redirects        # to /library/{id}
  tests/e2e/library.spec.ts, library-categories.spec.ts, paper-screen.spec.ts, project-papers.spec.ts
```

## Complexity Tracking

- **Dropping `document.project_id`, rather than keeping it as "the first project".** Keeping it would leave two truths about where a paper is, and every future read would have to pick one. The column has a dozen readers, all listed in decision 2, so moving them is bounded.

## Risks

- **Migration on real data.** It's the first migration that moves ownership. T002 runs it on a throwaway copy of the real database (`pg_dump` into a scratch database), checks that the CAT-Q paper is a member of its project with its highlights and citations intact, and only then is it applied for real, by the researcher.
- **Tests that assume `project_id`:** factories, fakes and dozens of contract tests build papers with `project_id=`. `make_document(session, project)` gains the membership itself, so tests keep their shape. T003 updates the rest in one pass, with the suite as the check.
- **Drag-and-drop accessibility:** every drag has a keyboard path. "Categories…" in the row menu does the same thing.
