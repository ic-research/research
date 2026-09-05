# Quickstart: Article Generation & Evaluation

Validates Stories 1-3 end-to-end. Assumes the stack from [003's quickstart](../003-notes-editor/quickstart.md) is already up, with a `ready` document that has non-empty notes (`PATCH /api/notes/{note_id}` with real content first).

## Scenario 1 — Generate a draft, and it persists (Story 1, FR-001, FR-004)

1. `POST /api/documents/{id}/article`.
2. **Expected**: `201` with a `title` and non-empty `sections` array, each with a `heading` and `content`.
3. `GET /api/documents/{id}/article`.
4. **Expected**: the same title/sections come back — the draft was saved, not a one-shot response.

## Scenario 2 — Refuse generation with no notes (Story 1, FR-002, SC-002)

1. On a `ready` document whose note is empty, `POST /api/documents/{id}/article`.
2. **Expected**: `409` with `error: "no_notes"`; `GET .../article` afterward still returns `404`.

## Scenario 3 — Regeneration replaces, doesn't accumulate (Story 1, FR-005)

1. With an existing article, `POST /api/documents/{id}/article` again.
2. **Expected**: `GET .../article` shows the new title/sections, with the same article `id` as before (same row, not a new one).

## Scenario 4 — Evaluate and get a clear result either way (Story 2, FR-006–FR-009)

1. `POST /api/articles/{article_id}/evaluate`.
2. **Expected**: `200` with `coverage_gaps`/`unsupported_claims` arrays (possibly empty) and a non-empty `overall_assessment` that plainly states whether issues were found.
3. `GET /api/documents/{id}/article`.
4. **Expected**: the `evaluation` field is now populated with `stale: false`.

## Scenario 5 — Evaluating with no article yet (Story 2, FR-010)

1. On a document with no article, attempt to evaluate (there is no article id yet — the frontend would not offer this action; this scenario is validated by confirming `GET .../article` returns `404` in that state, which is what gates the evaluate action from being reachable).

## Scenario 6 — Regenerating marks the existing evaluation stale (Story 2, FR-011)

1. With an evaluated article (Scenario 4), `POST /api/documents/{id}/article` again to regenerate.
2. `GET /api/documents/{id}/article`.
3. **Expected**: `evaluation` is still present (not deleted) but now has `stale: true`.

## Scenario 7 — Revise one section, the rest is untouched (Story 3, FR-012–FR-014)

1. With an existing article of 2+ sections, note the `content` of every section.
2. `POST /api/articles/{article_id}/sections/0/revise` with `{"instruction": "make this more concise"}`.
3. **Expected**: `200`; section `0`'s content changed; every other section's `heading`/`content` is byte-identical to before (SC-004).

## Scenario 8 — Revising an out-of-range section (Story 3, FR-014)

1. `POST /api/articles/{article_id}/sections/99/revise` with `{"instruction": null}`.
2. **Expected**: `404` with `error: "section_not_found"`; `GET .../article` shows the article completely unchanged.

## Cross-reference

- Endpoint shapes: [contracts/api.md](./contracts/api.md)
- Table definitions: [data-model.md](./data-model.md)
- Decisions behind each scenario: [research.md](./research.md)
