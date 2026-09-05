# Quickstart: Agentic AI Research Platform (Platform-Level Validation)

This validates the shared foundation (docker stack, provider abstraction, data model, contracts) that every feature slice builds on. Per-feature slices add their own quickstart scenarios for their specific flows once implemented.

## Prerequisites

- Docker + Docker Compose
- Node 20+, Python 3.12+ (for running frontend/backend outside containers during development)
- An API key for at least one supported `MODEL_PROVIDER` (e.g. `ANTHROPIC_API_KEY`), set in `.env`

## Setup

```bash
docker compose up -d postgres qdrant redis
```

```bash
cd apps/api && pip install -e . && alembic upgrade head
```

```bash
cd apps/web && npm install
```

## Validation Scenario 1 — Provider abstraction (Principle III, SC-006)

1. Set `MODEL_PROVIDER=anthropic` in `.env`, run the backend test suite: `pytest apps/api/tests`.
2. Change only `MODEL_PROVIDER=openai` (with the corresponding API key set), rerun the same suite with no code changes.
3. **Expected outcome**: both runs pass without touching any file under `app/agents/` or `app/api/` — confirms provider swap is configuration-only.

## Validation Scenario 2 — Ingestion → grounded chat (User Story 1)

1. Start `apps/api` and `apps/web`.
2. `POST /api/documents` with a sample research PDF (<30 pages).
3. Poll `GET /api/documents/{id}/status` until `ingestion_status = "ready"`.
4. Open the document in the viewer, select a sentence, confirm it populates the chat input (frontend behavior — verify via Playwright test asserting the chat input's value equals the selected DOM text).
5. Submit the chat question; `POST /api/documents/{id}/chat`.
6. **Expected outcome**: a streamed answer completes with `status: "complete"` and non-empty `cited_chunk_ids` that belong to the uploaded document (assert via `chunk_ref.document_id` match) — never chunks from a different document.

## Validation Scenario 3 — Notes never write themselves (Principle II, FR-009)

1. With a document `ready`, create a note via `PATCH /api/notes/{note_id}` with user content.
2. Wait 30+ seconds with no further action.
3. **Expected outcome**: `GET /api/documents/{id}/notes` returns unchanged content — no new `note_revision` rows appear without an explicit `/extend` call.
4. Call `POST /api/notes/{note_id}/extend` with a selected span; confirm the response is a `proposal_id` and that `note.content_markdown` is **unchanged** until `/accept` is called.

## Validation Scenario 4 — Article generation refuses on empty notes (FR-016)

1. Pick a `ready` document with zero notes.
2. `POST /api/documents/{id}/article`.
3. **Expected outcome**: `409` response with a clear message; no `article` row created.

## Validation Scenario 5 — Oversized document rejected (SC-007)

1. `POST /api/documents` with a file >20MB or >100 pages.
2. **Expected outcome**: `4xx` response identifying which limit was exceeded; no `document` row left in a stuck `pending`/`processing` state.

## Contract & data-model cross-reference

- Endpoint shapes: [contracts/api-overview.md](./contracts/api-overview.md)
- Entity/field definitions: [data-model.md](./data-model.md)
- Technology decisions behind each scenario above: [research.md](./research.md)
