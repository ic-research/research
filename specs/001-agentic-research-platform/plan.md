# Implementation Plan: Agentic AI Research Platform (Platform-Level)

**Branch**: `001-agentic-research-platform` | **Date**: 2026-09-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-agentic-research-platform/spec.md`

**Note**: This is the **platform-level architecture plan**. It exists to establish the shared technical foundation (monorepo layout, provider abstraction, data model, cross-cutting contracts) that every subsequent feature slice's own `plan.md` (ingestion+viewer+explainer, notes editor, article generation) will build on and reference — it does not itself get implemented via a single `/speckit-tasks` pass. Per-feature slices still get their own `specs/NNN-.../plan.md` for implementation-ready task breakdown.

## Summary

Build a local-first, single-user platform for reading research papers with AI-assisted explanation, manual note-taking with on-demand AI extension, and AI-assisted article drafting from those notes. Technical approach: a Next.js + Tailwind frontend talks to a FastAPI backend; the backend normalizes PDF/Docx into text, chunks and embeds it into Qdrant, and exposes chat/notes/article endpoints backed by LangGraph agent graphs that use a provider-agnostic LangChain LLM/embeddings layer. PostgreSQL holds all durable relational state (documents, notes, chat turns, articles, evaluation reports); Redis is introduced only where a specific feature needs it (background ingestion jobs).

## Technical Context

**Language/Version**: Python 3.12 (backend), TypeScript 5.x / Node 20+ (frontend)

**Primary Dependencies**: FastAPI, LangChain, LangGraph, SQLAlchemy + Alembic (Postgres ORM/migrations), qdrant-client, Next.js 14+ (App Router), Tailwind CSS, react-pdf (pdf.js binding) for the viewer

**Storage**: PostgreSQL (relational: documents, notes, chat turns, articles, evaluation reports), Qdrant (chunk embeddings), Redis (background job queue + optional response caching — introduced by the ingestion feature slice, not a day-one dependency of every request)

**Testing**: pytest (backend contract/integration/unit tests), Playwright (frontend end-to-end: selection→chat, note autosave, article generation flows), Vitest/React Testing Library (frontend unit)

**Target Platform**: Local-first self-hosted deployment (Docker Compose: web, api, postgres, qdrant, redis); single machine, single user

**Project Type**: Web application (frontend + backend monorepo)

**Performance Goals**: Chat explanation round-trip suitable for a synchronous request/response or short stream (target: first token/response within a few seconds for typical retrieval + LLM latency); ingestion of a 100-page/20MB document completes within the SC-001/SC-007 budget without blocking the UI (async job, not a blocking HTTP call)

**Constraints**: 100 pages / 20MB max per ingested document (SC-007); no autonomous writes to notes/articles (constitution Principle II); AI provider swap via config only (constitution Principle III, SC-006); single-user, no auth (constitution Principle V)

**Scale/Scope**: Single user, a persistent library of documents (FR-018) accumulated over time — tens to low hundreds of documents is the realistic ceiling for a personal research tool, not a multi-tenant scale target

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance in this plan |
|---|---|
| I. Spec-Driven Development | This plan derives entirely from `spec.md`; no functionality here is invented outside its Functional Requirements. Feature slices below will each get their own spec→plan→tasks cycle. |
| II. Human Stays the Editor of Record | Data model (below) marks every AI-authored span (chat responses, AI-proposed note extensions, article drafts) as distinct from user-authored content, with an explicit acceptance step for notes (FR-009, FR-010) and articles (evaluation-before-final, FR-012). No background jobs write to `notes` or `articles` tables except in direct response to a user-triggered API call. |
| III. Provider-Agnostic AI Layer | All LLM/embedding access goes through a single `app/providers/` module exposing LangChain `BaseChatModel`/`Embeddings` factories built from env config; no agent or route imports `anthropic`/`openai` SDKs directly (verified as a lint/review rule, see quickstart.md). |
| IV. Composable Agents, Explicit State | Each of explainer, visualizer, notes-to-article, evaluator is its own LangGraph graph in `app/agents/<name>/graph.py` with a typed `TypedDict`/Pydantic state; a shared `app/agents/orchestration.py` module is the only place that wires them together ("harness engineering" per spec's cross-cutting requirement). |
| V. Local-First, Single-User Simplicity | No `users`/`sessions`/`auth` tables in the data model. Docker Compose is the only deployment target considered. |
| VI. Test the Contract, Not the Model | Test plan (quickstart.md) asserts parsing output shape, chunk boundaries, API schemas, and LangGraph state transitions — never exact LLM wording. |
| VII. Simplicity and YAGNI | Redis appears in Technology Constraints but is deliberately absent from the day-one request path here; it is scoped to the ingestion feature slice's own plan when async job handling is designed. No caching layer, message bus, or multi-service split beyond `web`/`api` is introduced. |

No violations requiring Complexity Tracking justification.

## Project Structure

### Documentation (this feature)

```text
specs/001-agentic-research-platform/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
└── tasks.md               # Not generated for this platform-level plan — see per-feature slices
```

### Source Code (repository root)

```text
apps/
├── web/                          # Next.js + Tailwind frontend
│   ├── app/
│   │   ├── library/               # document list/upload (FR-018)
│   │   ├── documents/[id]/        # viewer + chat + notes for one document
│   │   └── documents/[id]/article # article draft + evaluation view
│   ├── components/
│   │   ├── viewer/                 # PDF viewer, text-selection → chat handoff (FR-003, FR-004)
│   │   ├── chat/                    # chat panel, AI-error/retry UI (FR-005, FR-019)
│   │   ├── notes/                   # notes editor, AI-extend proposal UI (FR-007..FR-010)
│   │   └── article/                 # article draft + evaluation report view (FR-011..FR-013)
│   └── lib/                          # API client, types shared with backend contracts
│
├── api/                            # FastAPI backend
│   ├── app/
│   │   ├── api/                     # route handlers (documents, chat, notes, articles)
│   │   ├── agents/
│   │   │   ├── explainer/graph.py    # LangGraph: concept explainer
│   │   │   ├── visualizer/graph.py   # LangGraph: Mermaid diagram generator
│   │   │   ├── article_writer/graph.py # LangGraph: notes-to-article
│   │   │   ├── evaluator/graph.py    # LangGraph: article evaluation
│   │   │   └── orchestration.py       # shared harness wiring graphs to routes
│   │   ├── ingestion/                 # PDF/Docx parsing, chunking (FR-001, FR-002)
│   │   ├── providers/                  # LangChain LLM + embeddings factory (Principle III)
│   │   ├── models/                      # SQLAlchemy models + Pydantic schemas
│   │   └── db/                           # Postgres session, Qdrant client, Redis client
│   └── tests/
│       ├── contract/                      # API schema + agent-state contract tests
│       ├── integration/                    # ingestion→chat, notes-extend, article-gen flows
│       └── unit/
│
docker-compose.yml                          # postgres, qdrant, redis, api, web
```

**Structure Decision**: Web application monorepo (`apps/web` + `apps/api`), matching the frontend/backend split mandated by the constitution's Technology Constraints. Agent graphs live under `apps/api/app/agents/`, one directory per capability, satisfying Principle IV. This structure is shared by all future feature-slice plans — they add files under these directories rather than restructuring.

## Complexity Tracking

*No Constitution Check violations — this section is intentionally empty.*
