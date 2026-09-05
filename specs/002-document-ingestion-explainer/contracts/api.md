# API Contract: Document Ingestion, Viewer & Concept Explainer

Concrete request/response shapes for this feature, narrowing the platform's [contracts/api-overview.md](../001-agentic-research-platform/contracts/api-overview.md) "Documents" and "Chat" groups to exactly what Stories 1-3 need. Unauthenticated (Principle V).

## POST /api/documents

Upload a document (Story 1).

**Request**: `multipart/form-data`, field `file` (PDF or Docx).

**Response `201`**:
```json
{ "id": "uuid", "title": "string", "ingestion_status": "processing" }
```

**Response `422`** (oversized, FR-001/SC-004):
```json
{ "error": "file_too_large", "message": "Document exceeds the 20MB limit.", "limit": "20MB" }
```
or
```json
{ "error": "too_many_pages", "message": "Document exceeds the 100-page limit.", "limit": 100 }
```

## GET /api/documents

List the library (Story 1, FR-005).

**Response `200`**:
```json
[
  { "id": "uuid", "title": "string", "ingestion_status": "processing|ready|failed", "last_opened_at": "iso8601|null" }
]
```

## GET /api/documents/{id}/status

Poll ingestion status (Story 1, research.md §1).

**Response `200`**:
```json
{ "ingestion_status": "processing|ready|failed", "ingestion_error": "string|null" }
```

## GET /api/documents/{id}

Fetch document detail + normalized content reference for the viewer (Story 2).

**Response `200`**:
```json
{ "id": "uuid", "title": "string", "ingestion_status": "ready", "page_count": 12, "normalized_content_url": "string" }
```

**Response `409`** if `ingestion_status != ready` (Edge Case: viewer must not open a non-ready document):
```json
{ "error": "not_ready", "ingestion_status": "processing" }
```

## POST /api/documents/{id}/chat

Submit a question, with optional selected text (Story 3, FR-007/FR-008).

**Request**:
```json
{ "question": "string", "selected_text": "string|null" }
```

**Response**: SSE stream on the same connection —
- zero or more `event: token` frames: `data: {"text": "..."}`
- terminal `event: complete`: `data: {"chat_turn_id": "uuid", "answer": "string", "cited_chunk_ids": ["uuid", ...]}`
- terminal `event: error`: `data: {"chat_turn_id": "uuid", "message": "string"}` (FR-011 — frontend renders inline error + retry, preserving the original question client-side)

**Response `409`** if the document isn't `ready` (rejects immediately, no SSE stream opened):
```json
{ "error": "document_not_ready" }
```

## GET /api/documents/{id}/chat

Fetch chat history for a document (Story 3, FR-010).

**Response `200`**:
```json
[
  {
    "id": "uuid",
    "question": "string",
    "selected_text": "string|null",
    "answer": "string|null",
    "status": "pending|complete|failed",
    "cited_chunk_ids": ["uuid"],
    "created_at": "iso8601"
  }
]
```

## Cross-cutting rules

- Every response under `/api/documents/{id}/...` MUST 404 if `id` doesn't exist, and MUST only ever read/write rows with that exact `document_id` (FR-009) — no endpoint accepts a document id and then queries across documents.
- A failed chat request (`event: error`) MUST NOT create any row beyond the single `chat_turn` marked `failed` — no partial `chunk_ref` or cross-document writes occur on failure paths.
