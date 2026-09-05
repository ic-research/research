# Quickstart: Notes Editor with AI-Extend

Validates Stories 1-2 end-to-end. Assumes the stack from [002's quickstart](../002-document-ingestion-explainer/quickstart.md) is already up, with at least one `ready` document in the library.

## Scenario 1 — Autosave survives a reload (Story 1, SC-001)

1. `GET /api/documents/{id}/note` — note that it starts with empty `content`.
2. `PATCH /api/notes/{note_id}` with `{"content": "My first observation about the methodology."}`.
3. `GET /api/documents/{id}/note` again.
4. **Expected**: `content` matches exactly what was saved — no manual save step was needed.

## Scenario 2 — Nothing writes itself (Story 1, FR-003, SC-002)

1. With a saved note, wait 30+ seconds without calling any notes endpoint.
2. `GET /api/documents/{id}/note`.
3. **Expected**: `content` and `updated_at` are unchanged from step 1 — no background process touched it.

## Scenario 3 — Propose, then accept (Story 2, FR-006, FR-008, FR-009)

1. With note content `"Attention lets the model focus."`, call `POST /api/notes/{note_id}/extend` with `selected_passage: "Attention lets the model focus."`, matching `selection_start`/`selection_end`.
2. **Expected**: `201` with a `suggestion` string; `GET .../note` immediately after shows `content` **unchanged** and a non-null `pending_proposal`.
3. `POST /api/notes/{note_id}/proposal/accept`.
4. **Expected**: `GET .../note` now shows the suggestion merged into `content` at the selected location, and `pending_proposal` is `null`.

## Scenario 4 — Propose, then discard (Story 2, FR-009)

1. Repeat step 1 of Scenario 3.
2. `POST /api/notes/{note_id}/proposal/discard`.
3. **Expected**: `GET .../note` shows `content` byte-identical to before the extend request (SC-004), and `pending_proposal` is `null`.

## Scenario 5 — Reject an empty selection (Story 2, FR-007)

1. `POST /api/notes/{note_id}/extend` with `selected_passage: ""`.
2. **Expected**: `422` with `error: "empty_selection"`; no `note_proposal` is created.

## Scenario 6 — A new request replaces a pending one (Edge Case, FR-010)

1. Create a pending proposal (Scenario 3, step 1) but don't accept/discard it.
2. Call `POST /api/notes/{note_id}/extend` again with a different `selected_passage`.
3. **Expected**: `GET .../note` shows exactly one `pending_proposal`, matching the second request, not the first.

## Cross-reference

- Endpoint shapes: [contracts/api.md](./contracts/api.md)
- Table definitions: [data-model.md](./data-model.md)
- Decisions behind each scenario: [research.md](./research.md)
