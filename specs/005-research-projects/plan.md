# Implementation Plan: Research Projects

**Branch**: `005-research-projects` | **Date**: 2026-09-17 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-research-projects/spec.md`

## Summary

Make the project the root of the research desk. Papers always belong to a project. Notes, chat, and the article belong to the project; highlights stay on a paper. Research (`/projects/{id}`) and Write (`/projects/{id}/write`) are the two screens. Write is a freeform editor with generate / evaluate / selection-extend. Existing papers each become a one-paper project.

## Technical Context

**Language/Version**: Python 3.12 (backend), TypeScript 5.x / Node 20+ (frontend)

**Primary Dependencies**: FastAPI, SQLAlchemy + Alembic, LangChain + LangGraph (existing explainer, article writer, evaluator, note-extender), Next.js / Tailwind

**Storage**: PostgreSQL (`project`, re-keyed `note` / `chat_turn` / `article`, `article_proposal`); Qdrant payload gains `project_id` on new ingest; Redis ingestion queue unchanged

**Testing**: pytest contract/integration/unit for project APIs, migration-shaped models, explainer filter; Playwright for desk → Research → Write, quote-only notes, shared chat

**Target Platform**: Existing local-first Docker Compose stack — no new services

**Project Type**: Web application (`apps/web` + `apps/api`)

**Performance Goals**: Chat retrieval across a project’s papers stays a small top-k merge (same k as today, plus a focused-paper query)

**Constraints**: Unauthenticated single user; every paper has a `project_id`; one note / chat thread / article per project; highlighter rows remain `document_id`-scoped; desktop layout only

**Scale/Scope**: One user’s library of projects, each with a handful of papers

## Constitution Check

| Principle | Compliance in this plan |
|---|---|
| I. Spec-Driven Development | Plan traces FR-001–FR-015 in `spec.md`. |
| II. Human Stays the Editor of Record | Note and article selection-extend stay accept/discard. Generate-from-notes is an explicit replace of the project draft. Autosave writes only the researcher’s editor text. |
| III. Provider-Agnostic AI Layer | Explainer, writer, evaluator, extender keep using `app/providers/*`. No vendor SDK. |
| IV. Composable Agents, Explicit State | No new graph. Explainer state gains `document_ids` + `focused_document_id`. Writer still emits sections; API flattens to `content`. Extender is reused for the article. |
| V. Local-First, Single-User Simplicity | No auth. |
| VI. Test the Contract, Not the Model | Tests assert status codes, foreign-key scope, filter shape, persistence, quote-only append — never LLM wording. |
| VII. Simplicity and YAGNI | No paper-to-paper move UI, no version history, no responsive work, no new writing agent. |

No Complexity Tracking items.

## Project Structure

### Documentation (this feature)

```text
specs/005-research-projects/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code

```text
apps/api/app/models/project.py
apps/api/app/api/projects.py
apps/api/alembic/versions/0009_research_projects.py
apps/web/app/projects/[id]/page.tsx
apps/web/app/projects/[id]/write/page.tsx
```

Existing document / notes / chat / article modules are rewritten in place to the project-scoped contracts.

## Complexity Tracking

None.
