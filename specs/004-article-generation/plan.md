# Implementation Plan: Article Generation & Evaluation

**Branch**: `004-article-generation` | **Date**: 2026-09-05 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-article-generation/spec.md`

## Summary

Add the platform's final baseline capability: turn a document's notes into a structured draft article, check that draft against the notes on request, and revise a single section without regenerating the rest. Builds directly on [specs/003-notes-editor](../003-notes-editor/)'s monorepo layout, provider abstraction, and Postgres conventions — adding `article`/`evaluation_report` tables and two new agent modules (`article_writer`, `article_evaluator`). Like the note-extender, neither agent needs Qdrant or a background job: the input (the document's own notes) is already in hand, and generation/evaluation/revision are each a bounded, synchronous LLM call.

## Technical Context

**Language/Version**: Python 3.12 (backend), TypeScript 5.x / Node 20+ (frontend) — unchanged from 002/003

**Primary Dependencies**: FastAPI, SQLAlchemy + Alembic, LangChain + LangGraph (reusing `app/providers/llm.py` — no new provider code), Next.js/Tailwind (reusing the existing document page)

**Storage**: PostgreSQL only (`article`, `evaluation_report` tables) — no Qdrant/Redis involvement, same reasoning as 003's notes feature

**Testing**: pytest (contract tests for the articles API, unit tests for each agent's node, integration tests for the byte-identical/untouched-on-failure guarantees), Playwright (generate → view, evaluate → see report, revise-one-section flows)

**Target Platform**: Same local-first Docker Compose stack as 001-003 — no new services added

**Project Type**: Web application (extends the existing `apps/web` + `apps/api` monorepo)

**Performance Goals**: Generation under ~1 minute of processing (SC-001) — a single structured-output LLM call over one document's notes, materially smaller than a whole-paper ingestion; evaluation and single-section revision are each a single LLM call, comparable in latency to the note-extender

**Constraints**: A document has at most one current `article` (FR-005) and at most one `evaluation_report`, upserted only by an explicit evaluate request (FR-006, FR-011 — regenerating/revising the article does NOT delete or refresh an existing evaluation report; it only becomes stale relative to the article's new `updated_at`); a failed generation/evaluation/revision must leave prior saved state completely untouched (FR-015, SC-005)

**Scale/Scope**: One document → one current article → one current evaluation report; same single-user scale as the rest of the platform

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance in this plan |
|---|---|
| I. Spec-Driven Development | Plan derives entirely from `spec.md`'s FR-001–FR-015; no functionality beyond this feature's scope (e.g., draft history, export) is introduced. |
| II. Human Stays the Editor of Record | Generation, evaluation, and revision are all explicit, researcher-triggered actions (no automatic evaluation after generation, per spec Assumptions) — there is no autonomous-write surface here at all, since an Article is itself AI-authored content the researcher reviews, not a merge into pre-existing human text (unlike notes' accept/discard gate, which doesn't apply to a from-scratch draft). |
| III. Provider-Agnostic AI Layer | Both new agents call `app/providers/llm.get_chat_model()` — the same factory the explainer and note-extender already use. Zero new provider code. |
| IV. Composable Agents, Explicit State | `app/agents/article_writer/graph.py` holds two small graphs — `generate` (full draft) and `revise_section` (one section) — since both belong to the same "notes-to-article" capability the spec describes together and share prompt-building helpers; `app/agents/article_evaluator/graph.py` holds a single `evaluate` graph. Each graph has its own typed state and is independently invocable/testable, per the note-extender's precedent. |
| V. Local-First, Single-User Simplicity | No auth/session tables touched; no new services introduced. |
| VI. Test the Contract, Not the Model | Tests assert: a generation response has the right shape (title + sections) and persists; a revision changes exactly one section (byte-identical elsewhere, SC-004); a failure leaves prior state untouched (SC-005); an evaluation report's gap/claim lists have the right shape and its staleness flag reacts to article changes — never the actual generated wording. |
| VII. Simplicity and YAGNI | No draft history/versioning (spec's explicit Out of Scope) — `article` and `evaluation_report` are each a single upserted row per document/article, not append-only tables. No Qdrant grounding for generation, even though the explainer uses retrieval — the input here is just the document's one note, already fully in hand, so there is nothing to retrieve. |

No violations requiring Complexity Tracking justification.

## Project Structure

### Documentation (this feature)

```text
specs/004-article-generation/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/             # Phase 1 output
└── tasks.md               # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

Extends the existing monorepo from 002/003 — only new/changed paths are listed.

```text
apps/web/
├── app/documents/[id]/page.tsx      # gains a fourth pane or a linked article view (modified)
├── components/article/
│   ├── ArticleView.tsx               # renders title + sections, a "Generate" action
│   ├── EvaluationPanel.tsx           # gap/claim lists, staleness indicator
│   └── SectionReviseControl.tsx      # per-section "Revise" action + instruction input

apps/api/
├── app/
│   ├── api/articles.py                # generate, get, evaluate, revise-section endpoints
│   ├── agents/
│   │   ├── article_writer/graph.py     # LangGraph: `generate` and `revise_section` graphs
│   │   └── article_evaluator/graph.py  # LangGraph: `evaluate` graph
│   └── models/
│       ├── article.py                   # Article SQLAlchemy model
│       └── evaluation_report.py         # EvaluationReport SQLAlchemy model
└── tests/
    ├── contract/test_articles_api.py
    ├── integration/test_article_revision_flow.py
    └── unit/test_article_writer_graph.py, test_article_evaluator_graph.py
```

**Structure Decision**: Additive to the existing `apps/web` + `apps/api` skeleton — no restructuring. Mirrors the notes-editor and explainer features' shape (own `api/` route module, own `agents/<name>/graph.py`) for consistency across features per constitution Principle IV.

## Complexity Tracking

*No Constitution Check violations — this section is intentionally empty.*
