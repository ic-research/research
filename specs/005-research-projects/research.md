# Research: Research Projects

**Feature**: `005-research-projects` | **Date**: 2026-09-17

## 1. Project as the persistence root

**Decision**: Introduce a `project` table. `document.project_id` is required. `note`, `chat_turn`, and `article` unique/FK on `project_id` instead of `document_id`. Highlights and chunk refs stay on `document_id`.

**Rationale**: Spec FR-002/FR-005/FR-006/FR-010. Papers already have files and vectors; notes/chat/article become workspace-scoped.

**Alternatives considered**: Tag-based grouping (no real root); a “collection” that only lists papers (notes would stay per-paper).

## 2. Existing-library migration

**Decision**: One project per existing document, titled from the paper title. Move that paper’s note, chat turns, and article onto the new project. Highlighter rows stay on the document.

**Rationale**: User choice over concatenating the library into one project.

## 3. Chat retrieval across papers

**Decision**: Keep the explainer graph. Filter Qdrant with `should` matches on every ready `document_id` in the project. Run a focused-paper query first (top-k) and merge remaining project hits after, so the open paper is preferred without excluding others. New points also store `project_id` for future filters; existing points remain queryable by `document_id`.

**Rationale**: Constitution III/IV — no new vendor SDK, no new agent. Existing vectors lack `project_id`.

## 4. Write as freeform text

**Decision**: Article stores `title` + `content` (plain text / markdown). The notes-to-article writer still returns titled sections; the API flattens them into markdown headings in `content`. Evaluation parses headings back into sections for the existing evaluator. Selection-extend reuses the note-extender and an `article_proposal` row (accept/discard), replacing per-section revise as the user-facing edit.

**Rationale**: User asked for a freeform editor with AI, not a section list. Reuse writer/evaluator/extender (YAGNI, Principle IV).

## 5. Upload always lands in a project

**Decision**: `POST /api/projects` creates an empty project. `POST /api/projects/{id}/documents` adds a paper. Uploading from the desk/sidebar when no project is selected creates a project named from the paper, then adds the paper.

**Rationale**: FR-002. Empty projects remain valid.

## 6. Routes

**Decision**: `/` is the project desk. `/projects/{id}` is Research. `/projects/{id}/write` is Write. `/documents/{id}` redirects into the paper’s project.

**Rationale**: Matches the two-screen product. Old paper URLs should not 404 after migration.
