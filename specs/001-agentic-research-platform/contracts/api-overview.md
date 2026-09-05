# API Contract Overview: Agentic AI Research Platform

Platform-level contract sketch — the shape every feature slice's own contract must fit into. Each feature's `/speckit-plan` refines its own endpoint group into a full request/response schema (e.g. OpenAPI) before that slice's `/speckit-tasks`. All endpoints are unauthenticated (Principle V — single user, local-first).

## Documents (ingestion + library — feature slice: ingestion/viewer/explainer)

| Method | Path | Purpose | Key request/response fields |
|---|---|---|---|
| POST | `/api/documents` | Upload a PDF/Docx, enqueue ingestion | req: multipart file; resp: `{id, ingestion_status: "pending"}` |
| GET | `/api/documents` | List the document library (FR-018) | resp: `[{id, title, ingestion_status, last_opened_at}]` |
| GET | `/api/documents/{id}` | Fetch one document's metadata + normalized content reference | resp: `{id, title, ingestion_status, ingestion_error?, page_count}` |
| GET | `/api/documents/{id}/status` | Poll ingestion progress (Edge Case: ingestion-in-progress UI) | resp: `{ingestion_status, ingestion_error?}` |

Error contract: a `422`/`400` on oversized upload (>100 pages / 20MB, SC-007) with a body identifying which limit was exceeded (FR-014).

## Chat (explainer + visualizer — feature slice: viewer/explainer)

| Method | Path | Purpose | Key request/response fields |
|---|---|---|---|
| POST | `/api/documents/{id}/chat` | Submit a question (with optional `selected_text`); SSE stream of the explanation (research.md §6) | req: `{question, selected_text?}`; stream: token events, terminal `complete` or `error` event (FR-019) |
| GET | `/api/documents/{id}/chat` | List past chat turns for the document | resp: `[{id, question, answer, status, cited_chunk_ids}]` |
| POST | `/api/documents/{id}/chat/{turn_id}/visualize` | Request a diagram for a chat turn's concept (FR-006) | resp: `{diagram_markup}` (Mermaid) |

## Notes (feature slice: notes editor)

| Method | Path | Purpose | Key request/response fields |
|---|---|---|---|
| GET | `/api/documents/{id}/notes` | Fetch the document's note(s) | resp: `[{id, content_markdown, updated_at}]` |
| PATCH | `/api/notes/{note_id}` | Debounced autosave of user-authored content (FR-008) | req: `{content_markdown}` |
| POST | `/api/notes/{note_id}/extend` | Request an AI extension for a selected span (FR-009) | req: `{selected_span, instruction?}`; resp: `{proposal_id, content_markdown}` (an `ai_proposed` note_revision — not yet merged) |
| POST | `/api/notes/{note_id}/extend/{proposal_id}/accept` | Merge a proposal into the note (FR-010) | resp: updated `note` |
| POST | `/api/notes/{note_id}/extend/{proposal_id}/discard` | Reject a proposal | resp: `204` |

## Articles (feature slice: article generation + evaluation)

| Method | Path | Purpose | Key request/response fields |
|---|---|---|---|
| POST | `/api/documents/{id}/article` | Generate a draft from the document's notes (FR-011); `409` if zero notes exist (FR-016) | resp: `{id, status: "draft", sections}` |
| GET | `/api/articles/{id}` | Fetch a draft + its latest evaluation report | resp: `{id, status, sections, evaluation_report?}` |
| POST | `/api/articles/{id}/evaluate` | Run the evaluator agent against the current draft (FR-012) | resp: `{coverage_gaps, unsupported_claims, overall_assessment}` |
| POST | `/api/articles/{id}/sections/{section_id}/revise` | Regenerate/extend one section only (FR-013) | req: `{instruction?}`; resp: updated section |

## Cross-cutting rules for every endpoint

- Every response scoped to a `document_id` MUST filter all retrieval/generation by that id (FR-015) — enforced at the query layer per research.md §3, not left to prompt instructions.
- Failure responses for any AI-backed endpoint (chat, extend, article generate/evaluate/revise) MUST leave existing `note`/`article` rows untouched (Edge Cases) — writes only happen on confirmed success or explicit accept.
