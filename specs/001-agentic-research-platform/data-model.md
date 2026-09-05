# Phase 1 Data Model: Agentic AI Research Platform

Derived from spec.md's Key Entities. Relational entities live in PostgreSQL; `Chunk` vectors live in Qdrant (see research.md §3) with only a lightweight back-reference kept in Postgres for citation/debugging.

## document

Maps to spec's **Document** entity (FR-001, FR-018).

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| title | text | derived from filename or extracted metadata |
| source_filename | text | original upload name |
| file_size_bytes | integer | enforced ≤ 20MB at upload (SC-007) |
| page_count | integer | enforced ≤ 100 (SC-007) |
| ingestion_status | enum(`pending`, `processing`, `ready`, `failed`) | drives the "ingestion in progress" UI state (Edge Case) |
| ingestion_error | text, nullable | populated when `ingestion_status = failed` (FR-014) |
| normalized_markdown_path | text | pointer to stored normalized text (filesystem/object storage path) |
| created_at | timestamptz | for library ordering (FR-018) |
| last_opened_at | timestamptz, nullable | for library ordering (FR-018) |

**Lifecycle**: `pending` → `processing` → `ready` | `failed`. Only `ready` documents are selectable for chat/notes/article actions.

## chunk_ref

Lightweight Postgres mirror of what's embedded in Qdrant (spec's **Chunk** entity). The embedding vector itself lives only in Qdrant; this table exists so citations/debugging don't require a Qdrant round-trip for text.

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | equals the Qdrant point id |
| document_id | UUID, FK → document.id | |
| chunk_index | integer | ordering within the document |
| text | text | the chunk's normalized text |
| source_locator | text | page number / heading path, for grounding citations (FR-005, SC-003) |

## note

Maps to spec's **Note** entity (FR-007–FR-010).

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| document_id | UUID, FK → document.id | |
| content_markdown | text | current accepted content (user-authored + accepted AI spans merged) |
| ordering | integer | position among a document's notes, if the user has multiple note blocks |
| updated_at | timestamptz | last autosave (FR-008) |

## note_revision

Supports "revision history sufficient to distinguish user-authored vs. AI-proposed-then-accepted spans" from spec's Note entity, and the Principle II requirement that AI text stay visually distinct until accepted.

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| note_id | UUID, FK → note.id | |
| author | enum(`user`, `ai_proposed`, `ai_accepted`) | `ai_proposed` rows are pending suggestions not yet merged into `note.content_markdown` (FR-009, FR-010) |
| content_markdown | text | the span's content |
| created_at | timestamptz | |

## chat_turn

Maps to spec's **ChatTurn** entity (FR-005, FR-019).

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| document_id | UUID, FK → document.id | scoping enforced per FR-015 |
| selected_text | text, nullable | populated when the turn originated from a viewer selection (FR-004) |
| question | text | |
| answer | text, nullable | null while pending/streaming |
| status | enum(`pending`, `complete`, `failed`) | `failed` drives the inline-error+retry UI (FR-019) |
| cited_chunk_ids | UUID[] | chunk_ref ids the answer is grounded in, for SC-003 spot-checking |
| created_at | timestamptz | |

## visualization

Maps to spec's **Visualization** entity (FR-006).

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| chat_turn_id | UUID, FK → chat_turn.id, nullable | one of chat_turn_id/note_id is set |
| note_id | UUID, FK → note.id, nullable | |
| diagram_markup | text | Mermaid (or equivalent) source, per Clarifications |
| created_at | timestamptz | |

## article

Maps to spec's **Article** entity (FR-011–FR-013, FR-016).

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| document_id | UUID, FK → document.id | |
| title | text | |
| sections | jsonb | ordered list of `{heading, content_markdown}` |
| status | enum(`draft`, `evaluated`, `finalized`) | |
| generated_at | timestamptz | |

## evaluation_report

Maps to spec's **EvaluationReport** entity (FR-012).

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| article_id | UUID, FK → article.id | |
| coverage_gaps | jsonb | note topics missing from the draft |
| unsupported_claims | jsonb | draft claims not traceable to notes |
| overall_assessment | text | |
| created_at | timestamptz | |

## Relationships

```
document 1──* chunk_ref
document 1──* note
note     1──* note_revision
document 1──* chat_turn
chat_turn 1──0..1 visualization
note      1──0..1 visualization   (a note passage can also carry a diagram)
document 1──* article
article   1──* evaluation_report
```

## Validation rules carried over from spec

- `document.file_size_bytes` ≤ 20MB and `document.page_count` ≤ 100, enforced at upload time before `ingestion_status` moves past `pending` (SC-007, Edge Case).
- An `article` cannot be created for a `document` with zero `note` rows (FR-016).
- `chat_turn.document_id` must match the currently active/selected document; no query may join chunks across a different `document_id` (FR-015).
- `note_revision` rows with `author = ai_proposed` never mutate `note.content_markdown` directly — only a subsequent explicit "accept" action (creating an `ai_accepted` revision and updating `note.content_markdown`) does (FR-009).
