---
description: "Task list for Document Ingestion, Viewer & Concept Explainer"
---

# Tasks: Document Ingestion, Viewer & Concept Explainer

**Input**: Design documents from `/specs/002-document-ingestion-explainer/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: Included — the constitution's Principle VI ("Test the Contract, Not the Model") and this feature's plan.md both commit to a `tests/{contract,integration,unit}` layout, so contract/integration/unit tests are part of the task list, not optional.

**Organization**: Tasks are grouped by user story (US1/US2/US3, matching spec.md's P1/P2/P3) so each story is independently implementable, testable, and demoable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unmet dependencies)
- **[Story]**: US1, US2, or US3 — omitted for Setup/Foundational/Polish tasks

## Path Conventions

Monorepo per plan.md: `apps/api/app/...` (FastAPI backend), `apps/api/tests/...`, `apps/web/...` (Next.js frontend).

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Create `apps/web` and `apps/api` directory scaffolding per plan.md's Project Structure (package.json, pyproject.toml, base `__init__.py`/`app/` layout)
- [X] T002 [P] Initialize FastAPI app skeleton with a health-check route in `apps/api/app/main.py`
- [X] T003 [P] Initialize Next.js 14 (App Router) with Tailwind CSS configured in `apps/web`
- [X] T004 [P] Configure Python linting/formatting (ruff + black) in `apps/api` and ESLint/Prettier in `apps/web`
- [X] T005 Create `docker-compose.yml` at the repository root with `postgres`, `qdrant`, `redis`, `api`, `web` services
- [X] T006 [P] Initialize the Alembic migration environment in `apps/api/alembic/`

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work may begin until this phase is complete.

- [X] T007 Implement the async SQLAlchemy engine/session setup in `apps/api/app/db/session.py`
- [X] T008 Implement a Qdrant client wrapper that ensures the `document_chunks` collection exists (per platform research.md §3) in `apps/api/app/db/qdrant.py`
- [X] T009 Implement the Redis connection and `arq` `WorkerSettings` skeleton in `apps/api/app/db/redis.py`
- [X] T010 [P] Implement the `get_chat_model()` LangChain provider factory (env-driven, Principle III) in `apps/api/app/providers/llm.py`
- [X] T011 [P] Implement the `get_embeddings()` LangChain provider factory (env-driven, Principle III) in `apps/api/app/providers/embeddings.py`
- [X] T012 Create the `Document` SQLAlchemy model + Alembic migration (fields per data-model.md) in `apps/api/app/models/document.py`
- [X] T013 [P] Create the `ChunkRef` SQLAlchemy model + Alembic migration in `apps/api/app/models/chunk_ref.py`
- [X] T014 [P] Create the `ChatTurn` SQLAlchemy model + Alembic migration in `apps/api/app/models/chat_turn.py`
- [X] T015 [P] Create shared Pydantic request/response schemas (per contracts/api.md) in `apps/api/app/models/schemas.py`
- [X] T016 Wire FastAPI router registration and global error-handling middleware in `apps/api/app/main.py` (depends on T007-T015)

**Checkpoint**: Foundation ready — user story implementation can begin.

---

## Phase 3: User Story 1 - Upload a paper into the library (Priority: P1) 🎯 MVP

**Goal**: A researcher can upload a PDF/Docx, see it validated and added to their library, and watch it move from "processing" to "ready" (or "failed" with a clear reason) — entirely independent of viewing or chat.

**Independent Test**: Upload a valid PDF via the API, confirm a `document` row appears with `ingestion_status: "processing"`, and confirm it reaches `"ready"` (or `"failed"` with a reason for a bad fixture) — verifiable purely through the documents API/library list.

### Tests for User Story 1

- [X] T017 [P] [US1] Contract test for `POST /api/documents` (accepts valid upload, 422s on oversized/too-many-pages per contracts/api.md) in `apps/api/tests/contract/test_documents_api.py`
- [X] T018 [P] [US1] Integration test for the full ingestion pipeline reaching `ready` for a valid fixture and `failed` (with a reason) for a corrupted/password-protected fixture in `apps/api/tests/integration/test_ingestion_pipeline.py`
- [X] T019 [P] [US1] Unit test for chunk boundaries, ordering, and overlap in `apps/api/tests/unit/test_chunking.py`

### Implementation for User Story 1

- [X] T020 [US1] Implement PDF (pymupdf4llm) and Docx (python-docx) parsing to normalized markdown, raising specific errors for corrupted/password-protected/no-extractable-text inputs, in `apps/api/app/ingestion/parse.py`
- [X] T021 [P] [US1] Implement header-aware + recursive chunking (per platform research.md §2) in `apps/api/app/ingestion/chunk.py`
- [X] T022 [P] [US1] Implement chunk embedding via the embeddings provider factory in `apps/api/app/ingestion/embed.py`
- [X] T023 [US1] Implement the `arq` ingestion job — parse → chunk → embed → store `chunk_ref` rows and Qdrant points → update `document.ingestion_status`/`ingestion_error` — in `apps/api/app/ingestion/job.py` (depends on T020, T021, T022)
- [X] T024 [US1] Implement `POST /api/documents` (validate size ≤20MB / pages ≤100 before creating a row, then enqueue the ingestion job) in `apps/api/app/api/documents.py` (depends on T012, T023)
- [X] T025 [US1] Implement `GET /api/documents` (library list) and `GET /api/documents/{id}/status` in `apps/api/app/api/documents.py`
- [X] T026 [P] [US1] Implement the `DocumentList` component with 2-second status polling while any document is `processing` in `apps/web/components/library/DocumentList.tsx`
- [X] T027 [P] [US1] Implement the `UploadButton` component (client-side size/page-limit hint, calls `POST /api/documents`) in `apps/web/components/library/UploadButton.tsx`
- [X] T028 [US1] Implement the library page wiring `UploadButton` + `DocumentList` in `apps/web/app/library/page.tsx` (depends on T026, T027)

**Checkpoint**: User Story 1 is fully functional and independently testable/demoable (MVP).

---

## Phase 4: User Story 2 - Read the paper and select a passage (Priority: P2)

**Goal**: A researcher can open a "ready" document in an in-app viewer and have a text selection automatically populate the chat input, with a clear placeholder while a document is still processing.

**Independent Test**: Against a "ready" document (seeded directly, independent of Story 1's own pipeline run), open the viewer, select a text span, and confirm the chat input's value equals exactly that text.

### Tests for User Story 2

- [X] T029 [P] [US2] Contract test for `GET /api/documents/{id}` (200 when ready, 409 when not, per contracts/api.md) in `apps/api/tests/contract/test_documents_api.py`
- [X] T030 [P] [US2] Playwright e2e test asserting a viewer text selection populates the chat input with the exact selected text in `apps/web/tests/e2e/selection-to-chat.spec.ts`

### Implementation for User Story 2

- [X] T031 [US2] Implement `GET /api/documents/{id}` detail endpoint, returning 409 when `ingestion_status != ready`, in `apps/api/app/api/documents.py`
- [X] T032 [P] [US2] Implement the `PdfViewer` component (react-pdf render + native `window.getSelection()` capture, per platform research.md §5) in `apps/web/components/viewer/PdfViewer.tsx`
- [X] T033 [US2] Implement the document page with lifted selection state feeding the chat input, and a "still processing" placeholder for non-ready documents, in `apps/web/app/documents/[id]/page.tsx` (depends on T031, T032)

**Checkpoint**: User Stories 1 and 2 both work independently.

---

## Phase 5: User Story 3 - Ask about the selection and get a grounded explanation (Priority: P3)

**Goal**: A researcher can submit a question (with or without a selection) and get an explanation grounded strictly in the open document, with chat history persisted and failures shown inline with a retry that preserves the question.

**Independent Test**: Against a "ready," indexed document, submit a question about known content and confirm the streamed answer is topically grounded and its `cited_chunk_ids` all belong to that document (never another one in the library); confirm the turn persists in chat history afterward.

### Tests for User Story 3

- [X] T034 [P] [US3] Contract test for `POST /api/documents/{id}/chat` (SSE token/complete/error events) and `GET /api/documents/{id}/chat` (history) per contracts/api.md in `apps/api/tests/contract/test_chat_api.py`
- [X] T035 [P] [US3] Integration test proving chat grounding never mixes two documents' chunks (seed two `ready` documents, assert `cited_chunk_ids` only ever resolve to the queried document) in `apps/api/tests/integration/test_chat_grounding.py`

### Implementation for User Story 3

- [X] T036 [US3] Implement the explainer LangGraph graph — `retrieve` (Qdrant query filtered by `document_id`, top-5) → `generate` → `format` (attach `cited_chunk_ids`, set `status`) nodes with a typed state — in `apps/api/app/agents/explainer/graph.py` (depends on T010, T011, T013)
- [X] T037 [US3] Implement `POST /api/documents/{id}/chat` (409 if not ready; else create a `pending` `chat_turn`, invoke the explainer graph, stream `token`/`complete`/`error` SSE events, persist the final state) in `apps/api/app/api/chat.py` (depends on T014, T036)
- [X] T038 [US3] Implement `GET /api/documents/{id}/chat` history endpoint in `apps/api/app/api/chat.py`
- [X] T039 [P] [US3] Implement the `ChatPanel` component (message list, input, inline error + retry that preserves the original question per FR-011) in `apps/web/components/chat/ChatPanel.tsx`
- [X] T040 [US3] Wire `ChatPanel` into the document page, consuming the SSE stream and chat history endpoints, in `apps/web/app/documents/[id]/page.tsx` (depends on T033, T037, T038, T039)

**Checkpoint**: All three user stories are independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T041 [P] Run all six quickstart.md validation scenarios end-to-end and record results
- [X] T042 [P] Verify the provider-swap property (rerun the contract + integration suite with `MODEL_PROVIDER` changed, per platform SC-006) with zero code changes
- [X] T043 Add human-readable failure-reason mapping for the three known parse-failure cases (corrupted / password-protected / no extractable text) in `apps/api/app/ingestion/parse.py`
- [X] T044 [P] Add developer setup notes for running this feature's stack in `apps/api/README.md` and `apps/web/README.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories.**
- **User Stories (Phase 3-5)**: All depend on Foundational completion.
  - US1 has no dependency on US2/US3.
  - US2 depends only on Foundational (uses `document` model from Phase 2); it does not require US1's ingestion pipeline to be built (a `ready` fixture row can be seeded directly for its own tests).
  - US3 depends on `ChatTurn`/`ChunkRef` models (Phase 2) and, for realistic end-to-end demo, on US1 having produced `chunk_ref` rows — but its own contract/unit tests can run against seeded data independent of US1's pipeline.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### Within Each User Story

- Tests are written first and should fail before implementation.
- Parsing/chunking/embedding (US1) before the ingestion job that composes them.
- Models (Phase 2) before any endpoint that uses them.
- Backend endpoint before the frontend component that calls it, where the frontend task explicitly depends on it (see per-task `depends on` notes).

### Parallel Opportunities

- T002-T004, T006 (Setup) can run in parallel.
- T010, T011, T013, T014, T015 (Foundational) can run in parallel once T007-T009 land.
- T017-T019 (US1 tests) can run in parallel.
- T021, T022 (US1 parsing/chunking/embedding sibling files) can run in parallel with each other (not with T020, which they both build on conceptually but not file-wise — verify against T020's output shape).
- T026, T027 (US1 frontend components) can run in parallel.
- T029, T030 (US2 tests) can run in parallel.
- T034, T035 (US3 tests) can run in parallel.
- Once Foundational is done, US1/US2/US3 backend work can proceed in parallel across developers; only the final integration tasks (T033, T040) serialize on their story's own earlier tasks.

---

## Parallel Example: User Story 1

```bash
# Tests together:
Task: "Contract test for POST /api/documents in apps/api/tests/contract/test_documents_api.py"
Task: "Integration test for the ingestion pipeline in apps/api/tests/integration/test_ingestion_pipeline.py"
Task: "Unit test for chunking in apps/api/tests/unit/test_chunking.py"

# Parsing/chunking/embedding modules together:
Task: "Implement header-aware chunking in apps/api/app/ingestion/chunk.py"
Task: "Implement chunk embedding in apps/api/app/ingestion/embed.py"

# Frontend components together:
Task: "Implement DocumentList component in apps/web/components/library/DocumentList.tsx"
Task: "Implement UploadButton component in apps/web/components/library/UploadButton.tsx"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational — blocking).
2. Complete Phase 3 (US1).
3. **STOP and VALIDATE**: run quickstart.md Scenarios 1-3 against US1 alone.
4. This is already demoable: a working document library with real ingestion status, even with no viewer or chat yet.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → validate independently → demo the library/upload flow (MVP).
3. US2 → validate independently (quickstart Scenario 4) → demo viewer + selection.
4. US3 → validate independently (quickstart Scenarios 5-6) → demo the full read-and-ask loop; this completes the platform's User Story 1 baseline.
5. Polish → run the full quickstart suite, confirm the provider-swap property, ship.

### Parallel Team Strategy

With more than one developer: complete Setup + Foundational together, then split US1 (backend ingestion) / US2 (viewer) / US3 (chat) across developers once Phase 2 is done — US2 and US3's own test suites don't require US1's pipeline to be finished, only seeded fixture data, so real parallelism is available despite the priority ordering.
