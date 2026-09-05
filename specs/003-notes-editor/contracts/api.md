# API Contract: Notes Editor with AI-Extend

Narrows the platform's [contracts/api-overview.md](../001-agentic-research-platform/contracts/api-overview.md) "Notes" group to this feature's exact scope (one note per document, one pending proposal). Unauthenticated (Principle V).

## GET /api/documents/{document_id}/note

Fetch the document's note, creating an empty one on first access (research.md §1 — no explicit "create note" step).

**Response `200`**:
```json
{ "note_id": "uuid", "content": "string", "updated_at": "iso8601", "pending_proposal": { "selected_passage": "string", "suggestion": "string" } | null }
```

**Response `404`** if the document itself doesn't exist.

## PATCH /api/notes/{note_id}

Debounced autosave (FR-002, FR-004).

**Request**: `{ "content": "string" }`

**Response `200`**: `{ "note_id": "uuid", "updated_at": "iso8601" }`

**Response `5xx`**: the frontend treats any non-2xx as a failed save (FR-005) — retains the in-editor text, shows a "not saved" indicator, and retries on the next edit/debounce tick. No special error body format is required for this endpoint.

## POST /api/notes/{note_id}/extend

Request an AI continuation for a selected passage (FR-006, FR-007).

**Request**:
```json
{ "selected_passage": "string", "selection_start": 0, "selection_end": 0 }
```

**Response `201`** (creates or replaces the note's single pending proposal):
```json
{ "selected_passage": "string", "suggestion": "string" }
```

**Response `422`** if `selected_passage` is empty (FR-007):
```json
{ "error": "empty_selection", "message": "Select a passage in your note before asking for an extension." }
```

**Response `502`** if the underlying model call fails/times out (FR-011) — note content is guaranteed unchanged; no `note_proposal` row is created/left in an inconsistent state:
```json
{ "error": "extend_failed", "message": "string" }
```

## POST /api/notes/{note_id}/proposal/accept

Merge the pending proposal into the note (FR-009).

**Response `200`**: the updated note, same shape as `GET .../note`'s `content`/`updated_at` fields.

**Response `404`** if there is no pending proposal.

**Response `409`** if the note was edited since the proposal was created and the recorded offsets no longer apply (data-model.md validation rule) — the proposal is discarded as part of this response so the researcher isn't stuck; message tells them to reselect and retry.

## POST /api/notes/{note_id}/proposal/discard

Discard the pending proposal, leaving the note untouched (FR-009).

**Response `204`** — idempotent: also returns `204` if there was no pending proposal to discard (treated as already-discarded, not an error the frontend needs to surface).

## Cross-cutting rules

- Every note/proposal operation is scoped to the `note_id` (and transitively its `document_id`) in the URL — never another document's note (FR-012).
- FR-003/FR-009's guarantee is structural: only `PATCH .../{note_id}` and `POST .../proposal/accept` ever write `note.content`. `POST .../extend` only ever writes `note_proposal`.
