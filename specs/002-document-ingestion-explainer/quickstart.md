# Quickstart: Document Ingestion, Viewer & Concept Explainer

Validates Stories 1-3 end-to-end. Assumes the platform-level Docker Compose stack is already up (see [platform quickstart](../001-agentic-research-platform/quickstart.md)).

## Setup

```bash
docker compose up -d postgres qdrant redis
```

```bash
cd apps/api && alembic upgrade head && arq app.ingestion.job.WorkerSettings &
```

```bash
cd apps/api && uvicorn app.main:app --reload &
cd apps/web && npm run dev
```

## Scenario 1 — Upload and process a valid document (Story 1)

1. `curl -F "file=@fixtures/sample-paper.pdf" http://localhost:8000/api/documents` → expect `201` with `ingestion_status: "processing"`.
2. Poll `GET /api/documents/{id}/status` every few seconds.
3. **Expected**: status reaches `"ready"` within the SC-001 budget for a <30-page fixture; `GET /api/documents` shows it in the library list.

## Scenario 2 — Reject an oversized upload (Story 1, SC-004)

1. `curl -F "file=@fixtures/oversized-200page.pdf" http://localhost:8000/api/documents`.
2. **Expected**: `422` naming the exceeded limit; `GET /api/documents` does NOT list a new entry for it.

## Scenario 3 — Failed parse surfaces a reason (Story 1)

1. Upload `fixtures/password-protected.pdf`.
2. Poll status until `"failed"`.
3. **Expected**: `ingestion_error` is a specific, human-readable string (not null, not generic "error").

## Scenario 4 — Selection populates chat input (Story 2)

1. In the browser, open a `ready` document at `/documents/{id}`.
2. Select a sentence in the rendered PDF.
3. **Expected** (Playwright assertion): the chat input's value equals the exact selected text.

## Scenario 5 — Grounded, document-scoped explanation (Story 3)

1. With two different `ready` documents (A and B) in the library, open document A.
2. Submit a question about content known to be unique to document A.
3. **Expected**: the SSE stream ends with `event: complete`; `answer` is topically consistent with A; `cited_chunk_ids` all resolve to `chunk_ref` rows where `document_id = A` (never any B chunk).
4. Refresh the page, `GET /api/documents/A/chat` → the same turn is still present (FR-010).

## Scenario 6 — Chat failure preserves the question (Story 3, FR-011)

1. Temporarily misconfigure `MODEL_PROVIDER` (or point it at an invalid endpoint) and submit a chat question.
2. **Expected**: SSE ends with `event: error`; the frontend shows an inline error with a retry action, and the original question text remains in the input (not cleared) per FR-011.

## Cross-reference

- Endpoint shapes: [contracts/api.md](./contracts/api.md)
- Table definitions: [data-model.md](./data-model.md)
- Decisions behind each scenario: [research.md](./research.md)
