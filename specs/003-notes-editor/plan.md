# Implementation Plan: Notes Editor with AI-Extend

**Branch**: `003-notes-editor` | **Date**: 2026-09-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-notes-editor/spec.md`

## Summary

Add a per-document notes pane to the existing reading experience: durable, debounced-autosave plain-text notes with zero autonomous AI writes, plus an on-demand "extend this passage" action that shows the AI's suggestion as a distinct, unmerged proposal until the researcher explicitly accepts or discards it. Builds directly on [specs/002-document-ingestion-explainer](../002-document-ingestion-explainer/)'s monorepo layout, provider abstraction, and Postgres schema — adding `note`/`note_proposal` tables, a minimal single-node LangGraph "note extender" agent, and one new frontend pane. No new infrastructure (Qdrant/Redis) is needed — notes are plain relational data and the extend action is a single synchronous LLM call, not a retrieval or background-job workload.

## Technical Context

**Language/Version**: Python 3.12 (backend), TypeScript 5.x / Node 20+ (frontend) — unchanged from 002

**Primary Dependencies**: FastAPI, SQLAlchemy + Alembic, LangChain + LangGraph (reusing `app/providers/llm.py` from 002 — no new provider code), Next.js 14+/Tailwind (reusing the existing document page)

**Storage**: PostgreSQL only (`note`, `note_proposal` tables) — no Qdrant or Redis involvement; this feature has no retrieval or background-job workload

**Testing**: pytest (contract tests for the notes API, unit tests for the extender graph's node), Playwright (autosave-survives-reload, propose/accept/discard flow)

**Target Platform**: Same local-first Docker Compose stack as 001/002 — no new services added

**Project Type**: Web application (extends the existing `apps/web` + `apps/api` monorepo from 002)

**Performance Goals**: Autosave debounce of ~750ms (matches platform research.md §8); extend-request round trip under 15s (SC-003) for a typical passage — a single LLM call, no retrieval step, so materially simpler than the explainer's latency budget

**Constraints**: At most one pending proposal per note (FR-010); a failed/timed-out extend request must leave the note's saved content byte-identical (FR-011, SC-004); no note write may originate from anything but the researcher's own edit or an explicit accept (FR-003, constitution Principle II)

**Scale/Scope**: One note per document (spec's Out of Scope: no multi-section notes), same single-user scale as the rest of the platform

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance in this plan |
|---|---|
| I. Spec-Driven Development | Plan derives entirely from `spec.md`'s FR-001–FR-012; no notes/article code beyond this feature's scope is introduced. |
| II. Human Stays the Editor of Record | This is the principle's clearest test case: `note.content` is written only by the researcher's own debounced edits or a `POST .../proposal/accept` call. The extend endpoint (`POST .../extend`) never touches `note.content` — it only creates a `note_proposal` row, which stays inert until accepted. Data model enforces this by construction (`note.content` and `note_proposal` are separate columns/tables), not just by convention. |
| III. Provider-Agnostic AI Layer | The note-extender agent calls `app/providers/llm.get_chat_model()` — the exact same factory the explainer feature already uses. Zero new provider code. |
| IV. Composable Agents, Explicit State | `app/agents/note_extender/graph.py` is its own LangGraph graph with a typed state (`note_id`, `selected_passage`, `surrounding_context`, `suggestion`, `status`, `error`), a single `generate` node — deliberately minimal since extending a passage is one LLM call with no retrieval step, unlike the explainer's 3-node graph. Still independently invocable/testable outside the HTTP layer. |
| V. Local-First, Single-User Simplicity | No auth/session tables touched; no new services (Qdrant/Redis) introduced since this feature doesn't need them. |
| VI. Test the Contract, Not the Model | Tests assert: autosave persists exact content, a proposal is created without mutating `note.content`, accept merges exactly the proposed text, discard/failure leaves `note.content` byte-identical (SC-004) — never assert the LLM's actual suggested wording. |
| VII. Simplicity and YAGNI | No Qdrant/Redis dependency added — an earlier temptation would be to ground the extension in the document's chunk index like the explainer does, but the spec doesn't require that, so it's deliberately left out. One note per document (no sectioning) per the spec's explicit Out of Scope. |

No violations requiring Complexity Tracking justification.

## Project Structure

### Documentation (this feature)

```text
specs/003-notes-editor/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
└── tasks.md               # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

Extends the existing monorepo from 002 — only new/changed paths are listed; everything else (`app/db/`, `app/providers/`, the document/library pages) is reused unmodified.

```text
apps/web/
├── app/documents/[id]/page.tsx      # gains a third pane: NotesEditor (modified)
├── components/notes/
│   ├── NotesEditor.tsx               # debounced-autosave textarea + selection capture
│   └── ProposalBanner.tsx            # distinct AI-suggestion UI, accept/discard actions

apps/api/
├── app/
│   ├── api/notes.py                   # GET/PATCH note, POST extend, POST proposal/accept|discard
│   ├── agents/
│   │   └── note_extender/graph.py     # LangGraph: single `generate` node
│   └── models/
│       ├── note.py                     # Note SQLAlchemy model
│       └── note_proposal.py            # NoteProposal SQLAlchemy model
└── tests/
    ├── contract/test_notes_api.py
    ├── integration/test_note_extend_flow.py
    └── unit/test_note_extender_graph.py
```

**Structure Decision**: Additive to the existing `apps/web` + `apps/api` skeleton — no restructuring. Mirrors the explainer feature's shape (own `api/` route module, own `agents/<name>/graph.py`) so the pattern stays consistent across features per constitution Principle IV.

## Complexity Tracking

*No Constitution Check violations — this section is intentionally empty.*
