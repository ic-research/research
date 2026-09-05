---
description: "Task list for Article Generation & Evaluation"
---

# Tasks: Article Generation & Evaluation

**Input**: Design documents from `/specs/004-article-generation/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: Included, per the same constitution Principle VI rationale as 002/003 — tests assert structure/state transitions (a revision changes exactly one section, a failure leaves prior state untouched, staleness reacts correctly), never the AI's actual generated wording.

**Organization**: Tasks are grouped by user story (US1/US2/US3, matching spec.md's P1/P2/P3).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unmet dependencies)
- **[Story]**: US1, US2, or US3 — omitted for Setup/Foundational/Polish tasks

## Path Conventions

Extends the existing monorepo from 002/003: `apps/api/app/...`, `apps/api/tests/...`, `apps/web/...`. No new dependencies — reuses FastAPI, SQLAlchemy, LangChain/LangGraph, and Next.js/Tailwind already installed.

---

## Phase 1: Setup

- [X] T001 Create `apps/api/app/agents/article_writer/`, `apps/api/app/agents/article_evaluator/` (each with `__init__.py`), and `apps/web/components/article/` directory scaffolding

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work may begin until this phase is complete.

- [X] T002 [P] Create the `Article` SQLAlchemy model (id, document_id unique, title, sections JSONB, updated_at — data-model.md) in `apps/api/app/models/article.py`
- [X] T003 [P] Create the `EvaluationReport` SQLAlchemy model (article_id as PK/FK, coverage_gaps/unsupported_claims JSONB, overall_assessment, evaluated_article_version, created_at) in `apps/api/app/models/evaluation_report.py`
- [X] T004 Write the Alembic migration adding `article` and `evaluation_report` tables in `apps/api/alembic/versions/0003_articles.py` (depends on T002, T003; use `--autogenerate` now that `app/models/__init__.py` registers every model)
- [X] T005 [P] Add `ArticleRead`, `EvaluationRead`, `ReviseSectionRequest` Pydantic schemas (per contracts/api.md) in `apps/api/app/models/schemas.py`, and add `Article`/`EvaluationReport` to `apps/api/app/models/__init__.py`
- [X] T006 Register the articles router in `apps/api/app/main.py` (depends on T005)

**Checkpoint**: Foundation ready — user story implementation can begin.

---

## Phase 3: User Story 1 - Generate a first draft from my notes (Priority: P1) 🎯 MVP

**Goal**: A researcher with existing notes can generate a structured, saved draft article; a document with no notes gets a clear refusal instead of a fabricated draft.

**Independent Test**: Request an article for a document with real notes and confirm a structured (titled, sectioned) draft comes back and persists across a subsequent fetch.

### Tests for User Story 1

- [X] T007 [P] [US1] Contract test for `POST /api/documents/{id}/article` (incl. the no-notes 409) and `GET /api/documents/{id}/article` (incl. 404 when none exists) in `apps/api/tests/contract/test_articles_api.py`
- [X] T008 [P] [US1] Unit test for the article-writer graph's `generate` node — asserts title/sections shape, never the generated wording — in `apps/api/tests/unit/test_article_writer_graph.py`

### Implementation for User Story 1

- [X] T009 [US1] Implement the article-writer LangGraph `generate` graph (single node, notes → title + ordered sections, research.md §3) in `apps/api/app/agents/article_writer/graph.py`
- [X] T010 [US1] Implement `POST /api/documents/{id}/article` — reject with 409 if the document's note is empty, else generate and upsert the document's single `article` row (FR-005) — in `apps/api/app/api/articles.py` (depends on T002, T009)
- [X] T011 [US1] Implement `GET /api/documents/{id}/article` (404 if none; `evaluation` field is `null` until User Story 2 exists) in `apps/api/app/api/articles.py`
- [X] T012 [P] [US1] Implement the `ArticleView` component — title, ordered sections, a "Generate article" action — in `apps/web/components/article/ArticleView.tsx`
- [X] T013 [US1] Wire `ArticleView` into the document page in `apps/web/app/documents/[id]/page.tsx` (depends on T012)

**Checkpoint**: User Story 1 is fully functional and independently testable/demoable (MVP).

---

## Phase 4: User Story 2 - Check the draft against my notes (Priority: P2)

**Goal**: A researcher can evaluate the current article against its source notes and get a plain-language report of coverage gaps and unsupported claims, which is clearly flagged stale if the article changes afterward.

**Independent Test**: With an existing article, request an evaluation and confirm the report's gap/claim lists and overall assessment are present; regenerate the article and confirm the same report is still visible but now flagged stale.

### Tests for User Story 2

- [X] T014 [P] [US2] Contract test for `POST /api/articles/{id}/evaluate` in `apps/api/tests/contract/test_articles_api.py`
- [X] T015 [P] [US2] Unit test for the article-evaluator graph's `evaluate` node — asserts the coverage_gaps/unsupported_claims/overall_assessment shape, including the empty-lists "no issues" case (FR-009) — in `apps/api/tests/unit/test_article_evaluator_graph.py`
- [X] T016 [P] [US2] Integration test proving the evaluation report persists through a regeneration/revision but its `stale` flag (computed at read time, research.md §2) flips to true (FR-011) in `apps/api/tests/integration/test_evaluation_staleness.py`

### Implementation for User Story 2

- [X] T017 [US2] Implement the article-evaluator LangGraph `evaluate` graph (single node, structured output per research.md §4) in `apps/api/app/agents/article_evaluator/graph.py`
- [X] T018 [US2] Implement `POST /api/articles/{id}/evaluate` — upsert the article's single `evaluation_report` row, snapshotting `article.updated_at` as `evaluated_article_version`; never touches `article` itself — in `apps/api/app/api/articles.py` (depends on T003, T017)
- [X] T019 [US2] Update `GET /api/documents/{id}/article` to include the real `evaluation` object with a `stale` flag (`evaluated_article_version != article.updated_at`) when a report exists (depends on T011, T018)
- [X] T020 [P] [US2] Implement the `EvaluationPanel` component — gap/claim lists, overall assessment, a staleness banner — in `apps/web/components/article/EvaluationPanel.tsx`
- [X] T021 [US2] Wire an "Evaluate" action and `EvaluationPanel` into `ArticleView` in `apps/web/components/article/ArticleView.tsx` (depends on T012, T020)

**Checkpoint**: User Stories 1 and 2 both work independently.

---

## Phase 5: User Story 3 - Fix just one section instead of starting over (Priority: P3)

**Goal**: A researcher can revise a single named section (optionally with an instruction) without any other section changing, and a failed revision leaves the whole article untouched.

**Independent Test**: With a multi-section article, revise one section and confirm only it changed; attempt to revise an out-of-range section and confirm a clear refusal with the article unchanged.

### Tests for User Story 3

- [X] T022 [P] [US3] Contract test for `POST /api/articles/{id}/sections/{index}/revise`, including the out-of-range 404 (FR-014), in `apps/api/tests/contract/test_articles_api.py`
- [X] T023 [P] [US3] Unit test for the article-writer graph's `revise_section` node in `apps/api/tests/unit/test_article_writer_graph.py`
- [X] T024 [P] [US3] Integration test proving a successful revision changes only the targeted section (byte-identical elsewhere, SC-004) and a failed one leaves `sections` completely unchanged (FR-013, FR-015) in `apps/api/tests/integration/test_article_revision_flow.py`

### Implementation for User Story 3

- [X] T025 [US3] Implement the article-writer graph's `revise_section` node/graph (full article + target section + optional instruction → replacement section, research.md §3/§5) in `apps/api/app/agents/article_writer/graph.py` (depends on T009, same file)
- [X] T026 [US3] Implement `POST /api/articles/{id}/sections/{index}/revise` — bounds-check `index` before calling the agent, overwrite only that array element on success, bump `article.updated_at` — in `apps/api/app/api/articles.py` (depends on T025)
- [X] T027 [P] [US3] Implement the `SectionReviseControl` component — per-section "Revise" action with an optional instruction input — in `apps/web/components/article/SectionReviseControl.tsx`
- [X] T028 [US3] Wire `SectionReviseControl` into each rendered section in `ArticleView` in `apps/web/components/article/ArticleView.tsx` (depends on T012, T027)

**Checkpoint**: All three user stories are independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T029 [P] Run all eight quickstart.md validation scenarios end-to-end
- [X] T030 [P] Playwright e2e test covering generate→view, evaluate→see report (+staleness after regenerate), and revise-one-section flows in `apps/web/tests/e2e/article-generation.spec.ts`
- [X] T031 [P] Add developer notes for this feature (article/evaluation lifecycle, staleness-at-read-time) to `apps/api/README.md` and `apps/web/README.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories.**
- **User Stories (Phase 3-5)**: All depend on Foundational completion. US1 has no dependency on US2/US3. US2's evaluate endpoint only needs an existing `article` row (seedable directly for its own tests, independent of US1's generation code). US3's revise endpoint likewise only needs an existing `article` row. The end-to-end UI flows (T021, T028) depend on `ArticleView` (T012) from US1.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### Parallel Opportunities

- T002, T003, T005 (Foundational) can run in parallel.
- T007, T008 (US1 tests) can run in parallel.
- T014, T015, T016 (US2 tests) can run in parallel.
- T022, T023, T024 (US3 tests) can run in parallel.
- T012 (ArticleView), T020 (EvaluationPanel), and T027 (SectionReviseControl) can each be built in parallel with their respective story's backend work.

---

## Parallel Example: User Story 2

```bash
# Tests together:
Task: "Contract test for POST /api/articles/{id}/evaluate in apps/api/tests/contract/test_articles_api.py"
Task: "Unit test for the evaluate node in apps/api/tests/unit/test_article_evaluator_graph.py"
Task: "Integration test for staleness in apps/api/tests/integration/test_evaluation_staleness.py"

# Backend graph and frontend panel together:
Task: "Implement the article-evaluator LangGraph graph in apps/api/app/agents/article_evaluator/graph.py"
Task: "Implement the EvaluationPanel component in apps/web/components/article/EvaluationPanel.tsx"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (US1).
3. **STOP and VALIDATE**: run quickstart.md Scenarios 1-3 against US1 alone — generating and persisting a draft is already a complete, demoable increment, and the platform's third and final baseline objective (read → notes → **article**) becomes reachable end-to-end for the first time.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → validate independently (quickstart Scenarios 1-3) → demo draft generation.
3. US2 → validate independently (quickstart Scenarios 4-6) → demo evaluation + staleness.
4. US3 → validate independently (quickstart Scenarios 7-8) → demo targeted section revision.
5. Polish → full quickstart suite + e2e tests, ship. This completes every user story in the platform baseline spec (001).
