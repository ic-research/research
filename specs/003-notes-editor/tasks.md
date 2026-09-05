---
description: "Task list for Notes Editor with AI-Extend"
---

# Tasks: Notes Editor with AI-Extend

**Input**: Design documents from `/specs/003-notes-editor/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: Included, per the same constitution Principle VI rationale as 002 — tests assert structure/state transitions (autosave persists exact content, accept/discard leave content byte-identical), never the AI's actual suggested wording.

**Organization**: Tasks are grouped by user story (US1/US2, matching spec.md's P1/P2).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unmet dependencies)
- **[Story]**: US1 or US2 — omitted for Setup/Foundational/Polish tasks

## Path Conventions

Extends the existing monorepo from 002: `apps/api/app/...`, `apps/api/tests/...`, `apps/web/...`. No new dependencies (`pyproject.toml`/`package.json` are unchanged — this feature reuses FastAPI, SQLAlchemy, LangChain/LangGraph, and Next.js/Tailwind already installed).

---

## Phase 1: Setup

- [X] T001 Create `apps/api/app/agents/note_extender/` (with `__init__.py`) and `apps/web/components/notes/` directory scaffolding

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work may begin until this phase is complete.

- [X] T002 [P] Create the `Note` SQLAlchemy model (fields per data-model.md: id, document_id unique, content, updated_at) in `apps/api/app/models/note.py`
- [X] T003 [P] Create the `NoteProposal` SQLAlchemy model (note_id as PK/FK, selected_passage, selection_start/end, suggestion, created_at) in `apps/api/app/models/note_proposal.py`
- [X] T004 Write the Alembic migration adding `note` and `note_proposal` tables in `apps/api/alembic/versions/0002_notes.py` (depends on T002, T003)
- [X] T005 [P] Add `NoteRead`, `NoteProposalRead`, `ExtendRequest` Pydantic schemas (per contracts/api.md) in `apps/api/app/models/schemas.py`
- [X] T006 Register the notes router in `apps/api/app/main.py` (depends on T005)

**Checkpoint**: Foundation ready — user story implementation can begin.

---

## Phase 3: User Story 1 - Write and keep notes for a document (Priority: P1) 🎯 MVP

**Goal**: A researcher can write notes for a document that autosave reliably, persist across reloads, and are never touched by anything but their own typing.

**Independent Test**: Type a note, wait for the debounce, reload, and confirm the content is exactly what was typed; separately, leave the note idle and confirm nothing changes it.

### Tests for User Story 1

- [X] T007 [P] [US1] Contract test for `GET /api/documents/{id}/note` (lazy-creates an empty note) and `PATCH /api/notes/{note_id}` in `apps/api/tests/contract/test_notes_api.py`
- [X] T008 [P] [US1] Integration test proving a saved note's content is unchanged after an idle period with no client activity (FR-003) in `apps/api/tests/integration/test_note_autosave.py`

### Implementation for User Story 1

- [X] T009 [US1] Implement `GET /api/documents/{id}/note` (create-on-first-access, per research.md §1) in `apps/api/app/api/notes.py` (depends on T002)
- [X] T010 [US1] Implement `PATCH /api/notes/{note_id}` in `apps/api/app/api/notes.py`
- [X] T011 [P] [US1] Implement the `NotesEditor` component — 750ms debounced autosave, in-editor text as the source of truth so a failed save never reverts/loses text (FR-005, research.md §3) — in `apps/web/components/notes/NotesEditor.tsx`
- [X] T012 [US1] Wire `NotesEditor` into the document page as a third pane in `apps/web/app/documents/[id]/page.tsx` (depends on T011)

**Checkpoint**: User Story 1 is fully functional and independently testable/demoable (MVP).

---

## Phase 4: User Story 2 - Ask AI to extend a specific passage of a note (Priority: P2)

**Goal**: A researcher can select a passage in their note, get an AI-suggested continuation shown as a distinct proposal, and choose to accept (merging it) or discard it (leaving the note untouched).

**Independent Test**: With an existing note, select a passage, request an extension, confirm the suggestion is visually distinct and doesn't alter saved content, then verify both the accept and discard paths leave the note in the correct state.

### Tests for User Story 2

- [X] T013 [P] [US2] Contract test for `POST /api/notes/{note_id}/extend` (incl. the empty-selection 422), `.../proposal/accept`, and `.../proposal/discard` in `apps/api/tests/contract/test_notes_api.py`
- [X] T014 [P] [US2] Unit test for the note-extender graph's `generate` node — asserts state shape/status transitions, never the suggested wording — in `apps/api/tests/unit/test_note_extender_graph.py`
- [X] T015 [P] [US2] Integration test proving: accept merges exactly the proposal's `suggestion` at the recorded offsets; discard and a simulated model failure both leave `note.content` byte-identical to before the request (FR-009, FR-011, SC-004) in `apps/api/tests/integration/test_note_extend_flow.py`

### Implementation for User Story 2

- [X] T016 [US2] Implement the note-extender LangGraph graph — single `generate` node, state `{note_id, selected_passage, surrounding_context, suggestion, status, error}` (research.md §4) — in `apps/api/app/agents/note_extender/graph.py`
- [X] T017 [US2] Implement `POST /api/notes/{note_id}/extend` — reject empty `selected_passage` with 422, else upsert the note's single `note_proposal` row (research.md §2) — in `apps/api/app/api/notes.py` (depends on T003, T016)
- [X] T018 [US2] Implement `POST /api/notes/{note_id}/proposal/accept` — merge `suggestion` into `note.content` at `selection_start`/`selection_end`, delete the proposal in the same transaction, 409 with a clear message if the note changed since the proposal was created (data-model.md validation rule) — in `apps/api/app/api/notes.py`
- [X] T019 [US2] Implement `POST /api/notes/{note_id}/proposal/discard` in `apps/api/app/api/notes.py`
- [X] T020 [P] [US2] Implement the `ProposalBanner` component — visually distinct suggestion display with Accept/Discard actions — in `apps/web/components/notes/ProposalBanner.tsx`
- [X] T021 [US2] Wire passage selection (`textarea.selectionStart`/`selectionEnd`, research.md §5), an "Extend" action, and `ProposalBanner` into `NotesEditor` in `apps/web/components/notes/NotesEditor.tsx` (depends on T011, T020)

**Checkpoint**: User Stories 1 and 2 both work independently.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [X] T022 [P] Run all six quickstart.md validation scenarios end-to-end
- [X] T023 [P] Playwright e2e test covering propose→accept and propose→discard flows in `apps/web/tests/e2e/notes-extend.spec.ts`
- [X] T024 [P] Add developer notes for this feature (note lifecycle, single-pending-proposal model) to `apps/api/README.md` and `apps/web/README.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories.**
- **User Stories (Phase 3-4)**: Both depend on Foundational completion. US1 has no dependency on US2. US2's tests/contract-level work can proceed independently of US1's frontend (a note can be seeded directly for US2's own tests), but the end-to-end UI flow (T021) depends on `NotesEditor` existing (T011) from US1.
- **Polish (Phase 5)**: Depends on both user stories being complete.

### Parallel Opportunities

- T002, T003, T005 (Foundational) can run in parallel.
- T007, T008 (US1 tests) can run in parallel.
- T013, T014, T015 (US2 tests) can run in parallel.
- T011 (US1 frontend) and T016 (US2 backend graph) can run in parallel — different files, independent stories.
- T020 (ProposalBanner) can run in parallel with backend US2 work (T017-T019).

---

## Parallel Example: User Story 2

```bash
# Tests together:
Task: "Contract test for extend/accept/discard in apps/api/tests/contract/test_notes_api.py"
Task: "Unit test for the note-extender graph in apps/api/tests/unit/test_note_extender_graph.py"
Task: "Integration test for accept/discard/failure state in apps/api/tests/integration/test_note_extend_flow.py"

# Backend graph and frontend banner together:
Task: "Implement the note-extender LangGraph graph in apps/api/app/agents/note_extender/graph.py"
Task: "Implement the ProposalBanner component in apps/web/components/notes/ProposalBanner.tsx"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (US1).
3. **STOP and VALIDATE**: run quickstart.md Scenarios 1-2 against US1 alone — durable, autosaving notes with zero autonomous writes, already a complete, demoable feature increment.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → validate independently (quickstart Scenarios 1-2) → demo durable notes.
3. US2 → validate independently (quickstart Scenarios 3-6) → demo the propose/accept/discard flow.
4. Polish → full quickstart suite + e2e tests, ship.
