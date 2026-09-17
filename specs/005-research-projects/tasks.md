# Tasks: Research Projects

## Phase 1 — Spec artifacts

- [X] T001 Spec, plan, data-model, contracts, research, quickstart, checklist

## Phase 2 — Data layer

- [X] T002 Project model; re-key Document, Note, ChatTurn, Article; ArticleProposal; content column
- [X] T003 Alembic 0009 with one-project-per-paper data migration
- [X] T004 Explainer retrieves across project document ids, boosting the focused paper
- [X] T005 Ingest stores `project_id` on Qdrant points

## Phase 3 — API

- [X] T006 Project CRUD + add/list papers; desk lists projects
- [X] T007 Paper DELETE no longer drops project note/chat/article
- [X] T008 Project note GET; keep PATCH/extend
- [X] T009 Project chat GET/POST/images; 409 when nothing is ready
- [X] T010 Project article GET (lazy), PATCH, generate, evaluate, extend/accept/discard

## Phase 4 — Web

- [X] T011 API client + desk of projects
- [X] T012 Research screen: paper list, PDF, project chat, project notes
- [X] T013 Write studio: freeform editor, AI actions, notes/review rail
- [X] T014 Sidebar project list; upload into selected project or create one

## Phase 5 — Tests

- [X] T015 Contract tests for projects, desk, notes, chat, articles, document delete
- [X] T016 Explainer filter unit/integration; article persist/evaluate/extend
- [X] T017 Playwright: Research, quote-only notes, shared chat, Write editor
