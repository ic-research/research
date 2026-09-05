# Phase 1 Data Model: Notes Editor with AI-Extend

## note

Maps to spec's **Note** entity (FR-001–FR-005). One row per `document`.

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| document_id | UUID, FK → document.id, unique | unique enforces "exactly one note per document" (research.md §1) |
| content | text | the researcher's saved, accepted content — never written by anything but their own edits or an accepted proposal |
| updated_at | timestamptz | last successful autosave (FR-002, FR-004) |

## note_proposal

Maps to spec's **Note Proposal** entity (FR-006–FR-010). At most one row per note (research.md §2).

| Field | Type | Notes |
|---|---|---|
| note_id | UUID, PK, FK → note.id | the note it belongs to; being the PK enforces the 1:0..1 relationship structurally |
| selected_passage | text | the exact substring the researcher selected when requesting the extension |
| selection_start | integer | offset into `note.content` at request time, for re-inserting on accept (research.md §5) |
| selection_end | integer | |
| suggestion | text | the AI's proposed continuation, not yet part of `note.content` |
| created_at | timestamptz | |

**Lifecycle**: created by `POST /api/notes/{note_id}/extend`; deleted by either `POST .../proposal/accept` (after merging `suggestion` into `note.content`) or `POST .../proposal/discard`. A new `extend` request while one exists overwrites it (upsert on `note_id`) rather than erroring, per FR-010.

## Validation rules carried over from spec

- `note.document_id` is unique — creating a second note for a document is not a supported operation (research.md §1); the API creates a note lazily (on first read/write) rather than requiring an explicit "create note" step.
- `POST .../extend` MUST reject an empty `selected_passage` (FR-007) before creating/overwriting a `note_proposal` row.
- Accepting a proposal MUST use `selection_start`/`selection_end` captured at request time to merge `suggestion` into `note.content` at the right location, then delete the `note_proposal` row in the same transaction — never leaving a stale proposal referencing an offset that no longer matches edited content. If the note was edited after the proposal was created (offsets no longer valid), accept MUST fail gracefully with a message to retry, rather than corrupting the note (an edge case not in the original spec, surfaced here as a necessary consequence of FR-009's "leave the note completely unchanged" guarantee applying equally to a botched accept).

## Relationships

```
document 1──0..1 note
note     1──0..1 note_proposal
```
