# Data Model: Research Projects

## Project

| Field | Type | Notes |
|---|---|---|
| id | UUID PK | |
| title | string | Display name; default “Untitled project” |
| created_at | timestamptz | |
| updated_at | timestamptz | |
| last_opened_at | timestamptz nullable | Set when Research or Write is opened |

**Lifecycle**: created empty or created around a first upload. Deleted only by explicit project delete, which also deletes member papers and project-scoped rows.

## Document (paper)

Existing row plus:

| Field | Type | Notes |
|---|---|---|
| project_id | UUID FK project.id | Required. Many papers per project. |

Highlights, chunk refs, original file, and ingestion status remain document-scoped.

Deleting a paper deletes its file, Qdrant points, chunk refs, and highlights. It does **not** delete the project note, chat, or article (FR-014).

## Note

`document_id` unique FK is replaced by `project_id` unique FK. One notebook per project, lazy-created on first GET.

## ChatTurn

`document_id` is replaced by:

| Field | Type | Notes |
|---|---|---|
| project_id | UUID FK project.id | Indexed. All turns in one thread. |
| focused_document_id | UUID FK document.id nullable | Paper that was open when asked; SET NULL if that paper is later deleted. |

## Article

`document_id` unique FK is replaced by `project_id` unique FK. `sections` JSONB is replaced by `content` text (default empty). `title` remains. Lazy-created on first GET so Write always has a row to patch.

## ArticleProposal

Mirrors `note_proposal`: `article_id` PK/FK, selected_passage, selection_start, selection_end, suggestion. At most one pending suggestion per article (FR-013).

## EvaluationReport

Unchanged shape (still 1:0..1 on article). Staleness still compares `evaluated_article_version` to `article.updated_at`. Source notes are the project note.

## Qdrant payload

Existing: `document_id`, `chunk_index`, `source_locator`, `text`.
Added on new ingest: `project_id`. Retrieval filters by the project’s ready `document_id`s so already-ingested points remain visible.

## Migration 0009

1. Create `project` and `article_proposal`.
2. Add nullable `project_id` / `focused_document_id` / `content` columns.
3. For each `document`, insert a project (title = document.title) and set `document.project_id`.
4. Copy `note.document_id` → `note.project_id` via the paper’s project; same for `article` and `chat_turn` (`focused_document_id` = old `document_id`).
5. Flatten each article’s `sections` into `content` markdown (`## heading` + body).
6. Drop old unique/FK columns (`note.document_id`, `article.document_id`, `article.sections`, `chat_turn.document_id`).
7. Make `document.project_id`, `note.project_id`, `article.project_id`, `chat_turn.project_id` NOT NULL.
