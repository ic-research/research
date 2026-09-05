# Phase 0 Research: Notes Editor with AI-Extend

Most infrastructure decisions (provider abstraction, monorepo layout, Postgres conventions) were already made in [specs/001-agentic-research-platform/research.md](../001-agentic-research-platform/research.md) and [specs/002-document-ingestion-explainer/research.md](../002-document-ingestion-explainer/research.md). This covers only what's specific to notes.

## 1. One note vs. multiple note blocks per document

**Decision**: Exactly one `note` row per `document`, a single free-form text field — no sectioning/ordering.

**Rationale**: The spec's Out of Scope explicitly defers multi-section notes; a single text field is the simplest structure that satisfies every functional requirement (FR-001–FR-005) and keeps autosave/proposal logic (one note = one thing to debounce, one thing to hold a pending proposal) trivially simple. The platform's own data-model.md left room for multiple notes per document later (an `ordering` field) — this feature just doesn't use it yet.

**Alternatives considered**: Multiple named sections (rejected — explicitly out of scope, adds UI/data-model complexity with no current requirement driving it).

## 2. Representing "one pending proposal at a time" (FR-010)

**Decision**: A single nullable `note_proposal` row per note (1:0..1 relationship, not 1:many), identified by the note's id as its own primary key. Requesting a new extension overwrites the existing proposal row (or creates it if none exists) rather than appending a history of proposals.

**Rationale**: The spec is explicit that only one proposal is ever live per note (Edge Cases) — modeling it as 1:0..1 makes "replace the pending proposal" a single upsert, and makes "is there a pending proposal" a simple existence check, rather than requiring a status filter over a growing history table that would need its own cleanup.

**Alternatives considered**: A `note_proposal` history table with a status column (`pending`/`accepted`/`discarded`) and an application-level "only one pending" invariant enforced in code (rejected — more moving parts for a constraint the data model can enforce structurally instead; per YAGNI, no requirement calls for keeping a history of past proposals).

## 3. Autosave debounce and failure UX

**Decision**: Reuses the platform's already-decided 750ms debounced `PATCH` (platform research.md §8) with no change. On a failed `PATCH`, the frontend keeps the in-progress text in the editor (never reverts to the last-saved server value) and shows a small inline "not saved" indicator, retrying on the next debounce tick or next edit.

**Rationale**: FR-005 requires never losing in-progress text on a failed save — the simplest way to guarantee that is for the editor's local state to always be the source of truth for what's displayed, with the server call being a one-way sync attempt that can silently retry, rather than a round-trip the UI depends on to render.

**Alternatives considered**: Optimistic-then-rollback-on-failure (rejected — directly risks FR-005/SC-002, since rolling back would discard the researcher's unsaved keystrokes).

## 4. Note-extender agent shape

**Decision**: A single-node LangGraph graph (`generate`) with state `{note_id, selected_passage, surrounding_context, suggestion, status, error}`. The node builds one prompt (surrounding note context + the selected passage + an instruction to continue/elaborate) and calls `get_chat_model()` directly — no retrieval step.

**Rationale**: Unlike the explainer (which must ground answers in the document's indexed content, justifying a `retrieve` node), extending a note passage only needs the note's own existing text as context, which is already in hand from the request — there's nothing to retrieve. A single node is the honest minimum that still satisfies constitution Principle IV's "explicit state, independently testable" bar.

**Alternatives considered**: Reusing the explainer's retrieval step to also ground extensions in the source document's chunks (rejected — not required by any FR here, would silently expand scope and add a Qdrant dependency to a feature that doesn't need one, violating YAGNI; can be revisited as its own future enhancement if a real need shows up).

## 5. Selection-to-extend wiring (frontend)

**Decision**: Same pattern as the viewer's selection-to-chat handoff (002 research.md §5): capture the note textarea's `selectionStart`/`selectionEnd` on the "Extend" action click, extract the substring, and send it plus the full note content as `surrounding_context` to the backend. No custom rich-text/contenteditable selection model needed since the note is plain text.

**Rationale**: `<textarea>` selection is a native, well-supported browser API (`element.selectionStart`/`selectionEnd`) — no need for a contenteditable-based rich editor just to support passage selection, consistent with the spec's Out of Scope on rich formatting.

**Alternatives considered**: A contenteditable-based editor (rejected — only needed if rich formatting were in scope, which it explicitly isn't).

---

All Technical Context items are resolved; no `NEEDS CLARIFICATION` markers remain.
