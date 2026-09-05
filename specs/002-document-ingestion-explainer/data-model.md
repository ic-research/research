# Phase 1 Data Model: Document Ingestion, Viewer & Concept Explainer

This feature implements exactly the `document`, `chunk_ref`, and `chat_turn` tables already defined in the platform's [data-model.md](../001-agentic-research-platform/data-model.md) — reproduced here with the field-level detail this feature's tasks need, plus the state machine and validation rules specific to this slice. `note`, `note_revision`, `visualization`, `article`, `evaluation_report` are **not** created by this feature.

## document

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| title | text | from filename unless metadata extraction yields a better title |
| source_filename | text | |
| file_size_bytes | integer | validated ≤ 20,971,520 (20MB) at upload, FR-001 |
| page_count | integer | validated ≤ 100 at upload, FR-001; PDF page count read before full parse; Docx uses an estimated page count (e.g., word-count heuristic) since Docx has no fixed pagination |
| ingestion_status | enum(`processing`, `ready`, `failed`) | no `pending` sub-state for this feature — status is set to `processing` synchronously at upload, since validation (size/page) already happened inline (FR-001) |
| ingestion_error | text, nullable | required when `ingestion_status = failed` (FR-004) |
| normalized_markdown_path | text, nullable | set once parsing succeeds |
| created_at | timestamptz | |
| last_opened_at | timestamptz, nullable | updated when the viewer opens the document |

**State machine**: `processing → ready` (success) or `processing → failed` (any parse/embed error, FR-004). Terminal states only — no retry-in-place; a failed document stays failed (research.md §5).

## chunk_ref

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | equals the corresponding Qdrant point id |
| document_id | UUID, FK → document.id, indexed | all queries filter by this (FR-009) |
| chunk_index | integer | ordering within the document |
| text | text | normalized chunk text |
| source_locator | text | page number (PDF) or heading path (Docx/PDF), for citation |

Written only during a successful ingestion job; a `failed` document has zero `chunk_ref` rows.

## chat_turn

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| document_id | UUID, FK → document.id, indexed | |
| selected_text | text, nullable | set when the turn originated from a viewer selection (FR-007) |
| question | text | |
| answer | text, nullable | null while `status = pending`/`failed` |
| status | enum(`pending`, `complete`, `failed`) | drives inline error+retry UI (FR-011) |
| error_message | text, nullable | set when `status = failed` |
| cited_chunk_ids | UUID[] | subset of `chunk_ref.id` the answer actually drew on (research.md §3); empty array if `status != complete` |
| created_at | timestamptz | for chat history ordering (FR-010) |

**State machine**: `pending → complete` (success) or `pending → failed` (FR-011). A "retry" from the UI creates a **new** `chat_turn` row with the same `question`/`selected_text` rather than mutating the failed one, keeping history accurate (FR-010).

## Validation rules

- Reject upload before any `document` row is created if `file_size_bytes > 20MB` or `page_count > 100` (FR-001, SC-004) — no row is left behind for a rejected upload.
- `chat_turn.cited_chunk_ids` must all have the same `document_id` as the `chat_turn` itself (FR-009) — enforced by construction, since retrieval is always Qdrant-filtered by `document_id` (platform research.md §3).
- A chat request against a `document` whose `ingestion_status != ready` MUST be rejected (mirrors Edge Case: viewer must not allow chat against a non-ready document).

## Relationships

```
document 1──* chunk_ref
document 1──* chat_turn
```

(`note`, `article`, `visualization` relationships from the platform data model are out of scope for this feature and not created.)
