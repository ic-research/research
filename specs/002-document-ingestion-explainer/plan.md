# Implementation Plan: Document Ingestion, Viewer & Concept Explainer

**Branch**: `002-document-ingestion-explainer` | **Date**: 2026-09-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-document-ingestion-explainer/spec.md`

## Summary

Deliver the platform's MVP slice: upload a PDF/Docx into a persistent library, process it asynchronously into normalized text + Qdrant embeddings, view it in-app with text selection feeding a chat input, and answer questions grounded in the open document via a LangGraph explainer agent, with chat history persisted per document. This plan implements directly on the foundation from [specs/001-agentic-research-platform/plan.md](../001-agentic-research-platform/plan.md) — same monorepo layout, provider abstraction, and Postgres/Qdrant schema — narrowing it to exactly this feature's scope (no notes, articles, or visualizer).

## Technical Context

**Language/Version**: Python 3.12 (backend), TypeScript 5.x / Node 20+ (frontend) — per platform plan

**Primary Dependencies**: FastAPI, `arq` (background ingestion jobs), `pymupdf4llm` + `python-docx` (parsing), LangChain + LangGraph (retrieval + explainer graph), qdrant-client, SQLAlchemy + Alembic, Next.js 14+, Tailwind CSS, `react-pdf`

**Storage**: PostgreSQL (`document`, `chunk_ref`, `chat_turn` tables — the subset of the platform data model this feature touches), Qdrant (`document_chunks` collection), Redis (`arq` job queue for ingestion only)

**Testing**: pytest + pytest-asyncio (parsing, chunking, ingestion pipeline, chat retrieval/grounding, API contract tests); Playwright (upload → status → viewer → selection → chat end-to-end); Vitest + RTL (viewer/chat component units)

**Target Platform**: Local-first Docker Compose stack (`web`, `api`, `postgres`, `qdrant`, `redis`) — unchanged from platform plan

**Project Type**: Web application (frontend + backend monorepo, `apps/web` + `apps/api` — unchanged from platform plan)

**Performance Goals**: First grounded chat response within SC-001's 2-minute upload-to-first-explanation budget for a <30-page document; ingestion of a 100-page/20MB document completes without blocking the upload request (async job, SC-005's "reasonable timeout")

**Constraints**: 100 pages / 20MB max per document (FR-001, SC-004); chat/embeddings must stay scoped to the single open document, never blending across documents (FR-009); AI provider swappable via config only (FR-012); no notes/article/visualizer code paths introduced by this feature (Out of Scope)

**Scale/Scope**: Single user, library expected to grow to tens–low hundreds of documents over time (inherited from platform plan's Scale/Scope)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance in this plan |
|---|---|
| I. Spec-Driven Development | This plan implements only what's in `spec.md` (FR-001–FR-012); no notes/article/visualizer code is introduced even though the platform plan's directory skeleton has placeholders for them. |
| II. Human Stays the Editor of Record | This feature has no autonomous-write surface (no notes/articles yet) — the only AI output is a chat answer the user reads, not content merged into anything without action. Satisfied trivially; will matter more in the notes-editor feature. |
| III. Provider-Agnostic AI Layer | Reuses `app/providers/llm.py` and `app/providers/embeddings.py` from the platform plan for both the explainer graph's chat model and the ingestion pipeline's embedder — no new provider-specific code added here (FR-012). |
| IV. Composable Agents, Explicit State | The explainer is `app/agents/explainer/graph.py`: a LangGraph graph with state `{document_id, question, selected_text, retrieved_chunks, answer, status}` and nodes `retrieve → generate → format`. Ingestion is a pipeline (parse → chunk → embed → store), not an agent, since it has no LLM decision-making — kept in `app/ingestion/`, not `app/agents/`, per the constitution's distinction between agent graphs and deterministic pipelines. |
| V. Local-First, Single-User Simplicity | No auth/session tables touched; Docker Compose only. |
| VI. Test the Contract, Not the Model | Tests assert: parser output is non-empty normalized text for valid fixtures and a specific error for invalid ones; chunk count/boundaries for a fixture document; `chat_turn.status` transitions and `cited_chunk_ids` are non-empty and belong to the correct `document_id`; never assert exact LLM wording (SC-003 is spot-checked manually/by a rubric, not asserted verbatim in CI). |
| VII. Simplicity and YAGNI | Redis/`arq` introduced here specifically because this feature needs async ingestion (research.md §7 of the platform plan already justified this) — first real use of the "introduce Redis only when a feature needs it" principle. No other new infrastructure added. |

No violations requiring Complexity Tracking justification.

## Project Structure

### Documentation (this feature)

```text
specs/002-document-ingestion-explainer/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
└── tasks.md               # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

Uses the monorepo skeleton from the platform plan; this feature adds/fills these specific paths (others remain empty placeholders for later features):

```text
apps/web/
├── app/
│   ├── library/                    # document list + upload UI (Story 1)
│   └── documents/[id]/             # viewer + chat UI (Stories 2-3)
├── components/
│   ├── library/UploadButton.tsx
│   ├── library/DocumentList.tsx
│   ├── viewer/PdfViewer.tsx         # react-pdf wrapper + selection capture
│   └── chat/ChatPanel.tsx           # input, message list, inline error+retry

apps/api/
├── app/
│   ├── api/
│   │   ├── documents.py             # POST/GET /api/documents, GET .../status
│   │   └── chat.py                  # POST/GET /api/documents/{id}/chat
│   ├── agents/
│   │   └── explainer/graph.py       # LangGraph: retrieve → generate → format
│   ├── ingestion/
│   │   ├── parse.py                  # PDF (pymupdf4llm) / Docx (python-docx) → markdown
│   │   ├── chunk.py                   # header-aware + recursive chunking
│   │   ├── embed.py                   # embeds chunks via app/providers/embeddings.py
│   │   └── job.py                      # arq task: parse → chunk → embed → store, updates document.status
│   ├── providers/                       # llm.py, embeddings.py (reused from platform plan, implemented now)
│   ├── models/                           # Document, ChunkRef, ChatTurn (SQLAlchemy + Pydantic)
│   └── db/                                # postgres session, qdrant client, redis/arq setup
└── tests/
    ├── contract/test_documents_api.py
    ├── contract/test_chat_api.py
    ├── integration/test_ingestion_pipeline.py
    ├── integration/test_chat_grounding.py
    └── unit/test_chunking.py
```

**Structure Decision**: Fills in the `apps/web` / `apps/api` skeleton from the platform plan with only the files this feature needs (documents + chat verticals). `notes/`, `article/`, `visualizer/` directories are not created by this feature — they appear when their own feature plans are executed, keeping this change reviewable as exactly Stories 1-3.

## Complexity Tracking

*No Constitution Check violations — this section is intentionally empty.*
