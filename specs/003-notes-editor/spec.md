# Feature Specification: Notes Editor with AI-Extend

**Feature Branch**: `003-notes-editor`

**Created**: 2026-09-05

**Status**: Draft

**Input**: User description: "Build the notes editor feature (User Story 2 from the platform baseline spec 001): a separate notes editor pane where the researcher manually writes and edits notes tied to a document, with persistent autosave, and an on-demand AI-extend action for a selected note passage that the researcher must explicitly accept before it becomes part of the note."

This feature realizes **User Story 2** of [specs/001-agentic-research-platform/spec.md](../001-agentic-research-platform/spec.md), building on the document library and reading experience already delivered by [specs/002-document-ingestion-explainer](../002-document-ingestion-explainer/spec.md). Article generation (User Story 3 of the baseline spec) is a later, separate feature that will consume the notes this one produces.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Write and keep notes for a document (Priority: P1)

While reading a document, the researcher writes their own free-form notes in a dedicated notes pane. Their notes save automatically as they type and are exactly as they left them the next time they open that document — with no AI ever adding, changing, or removing anything on its own.

**Why this priority**: This is the entire value of the feature on its own — a durable, private place to think while reading — and is the direct input the future article-generation feature will depend on. Nothing else in this feature matters if notes aren't reliably captured first.

**Independent Test**: Open a document, type a note, wait a moment, refresh the page, and confirm the note is still there unchanged. Separately, leave the notes pane open and idle for an extended period and confirm nothing appears in the note that the researcher didn't type.

**Acceptance Scenarios**:

1. **Given** the notes pane is open for a document, **When** the researcher types and then stops typing, **Then** the note is saved automatically without any explicit "save" action.
2. **Given** a note was saved, **When** the researcher closes and reopens the document later, **Then** the note's content is exactly what they left it as.
3. **Given** the researcher has typed nothing, **When** any amount of time passes, **Then** no note content is created or changed by anything other than their own typing.
4. **Given** the researcher is editing a note, **When** a save attempt fails (e.g., a network hiccup), **Then** the researcher is shown that the save didn't go through and their in-progress text is not lost from the editor.

---

### User Story 2 - Ask AI to extend a specific passage of a note (Priority: P2)

Partway through writing, the researcher selects a passage of their own note and asks the AI to elaborate on it. The AI's suggested continuation appears clearly marked as a suggestion, separate from the researcher's own words, and only becomes part of the note if the researcher explicitly accepts it.

**Why this priority**: This is a real accelerant for note-taking, but it is meaningless without Story 1's durable notes to extend, and the platform is still valuable with Story 1 alone — hence P2.

**Independent Test**: With an existing note, select a sentence, request an extension, and confirm the suggested text is visually distinct from the researcher's own text and does not alter the saved note until the researcher accepts it; confirm discarding it leaves the note exactly as it was.

**Acceptance Scenarios**:

1. **Given** the researcher has selected a non-empty passage within their note, **When** they request an extension, **Then** the AI's suggested continuation is displayed as a distinct, clearly-labeled proposal rather than being inserted directly into the note.
2. **Given** a proposal is showing, **When** the researcher accepts it, **Then** the proposed text is merged into the note at the selected location and the note is saved.
3. **Given** a proposal is showing, **When** the researcher discards it instead, **Then** the note remains exactly as it was before the request, with no trace of the discarded text.
4. **Given** the researcher has not selected any text, **When** they try to request an extension, **Then** the system asks them to select a passage first rather than guessing what to extend.
5. **Given** an extension request fails or times out, **When** the researcher checks their note, **Then** it is unchanged from before the request, and they see a clear failure message with the option to try again.

---

### Edge Cases

- What happens when the researcher requests a new extension while a previous proposal from the same note is still pending (not yet accepted or discarded)? The new request replaces the pending proposal — only one proposal is live per note at a time, avoiding a confusing stack of unresolved suggestions.
- What happens when the same document's notes are open in two browser tabs/windows at once? Out of scope for this feature, per the platform baseline spec's assumption: single-tab editing is the supported flow; behavior across tabs is undefined.
- What happens when the researcher deletes all text in a note? The note saves as empty — this is a valid, intentional state, not an error.
- What happens when the document the note belongs to is later deleted or fails re-ingestion? Out of scope here — no document-deletion flow exists yet in the platform (see specs/002-document-ingestion-explainer's Out of Scope).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a notes editor for each document, separate from the chat panel, where the researcher can freely write and edit text.
- **FR-002**: System MUST save note content automatically as the researcher edits, without requiring an explicit save action.
- **FR-003**: System MUST NOT write, modify, or remove any note content except as a direct, immediate result of the researcher's own typing or an explicit accept/discard action on an AI proposal (constitution Principle II).
- **FR-004**: System MUST persist notes durably so content is unchanged across page reloads and future visits to the same document.
- **FR-005**: System MUST show the researcher a clear indication when an autosave attempt fails, and MUST NOT discard their unsaved in-progress text when that happens.
- **FR-006**: System MUST let the researcher select a passage within their own note and request an AI-generated continuation for that specific passage.
- **FR-007**: System MUST reject an extension request that has no selected passage, with a message telling the researcher to select text first, rather than guessing what to extend.
- **FR-008**: System MUST present an AI-generated continuation as a visually distinct proposal, separate from the researcher's saved note content, until the researcher takes an explicit action on it.
- **FR-009**: System MUST merge a proposal into the note, at the location it was requested for, only when the researcher explicitly accepts it — and MUST leave the note completely unchanged if the researcher discards it instead.
- **FR-010**: System MUST keep at most one pending (unaccepted, undiscarded) proposal per note at a time; requesting a new extension while one is pending replaces it.
- **FR-011**: System MUST leave the note's saved content completely unchanged when an extension request fails or times out, and MUST show the researcher a clear failure message with a way to retry.
- **FR-012**: System MUST scope every note and every extension request to the correct document, never mixing a note's content or proposals with a different document's.

### Key Entities

- **Note**: The researcher's free-form written content for one document. Attributes: content, last-saved timestamp, the document it belongs to.
- **Note Proposal**: An AI-generated continuation awaiting the researcher's decision. Attributes: the passage it was requested for, its suggested content, and its status (pending, accepted, or discarded). At most one pending proposal exists per note at a time (Edge Cases).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A note typed by the researcher is retrievable, unchanged, after a page reload 100% of the time under normal conditions.
- **SC-002**: Zero reported incidents of note content being created, altered, or lost by anything other than the researcher's own typing or an explicit accept/discard action.
- **SC-003**: A researcher can go from selecting a passage to seeing a proposal in under 15 seconds for a typical note passage.
- **SC-004**: 100% of discarded or failed proposals leave the note byte-for-byte identical to its state immediately before the request.
- **SC-005**: A researcher can distinguish a pending AI proposal from their own written text without needing to ask or guess, verified by first-time users correctly identifying which is which in a usability check.

## Assumptions

- Builds on the document library and "ready" document lifecycle already established in [specs/002-document-ingestion-explainer](../002-document-ingestion-explainer/spec.md); notes only make sense for a document that exists in the library.
- Single user, local-first, no accounts (platform constitution Principle V) — "the researcher's notes" means the one local user's notes.
- A document has exactly one note (a single free-form text area) in this feature; splitting notes into multiple named sections per document is a possible future enhancement, not built here.
- Single-tab editing is the supported flow, per the platform baseline spec's clarified assumption; multi-tab conflict handling is explicitly out of scope.
- "Under 15 seconds" (SC-003) assumes typical AI response latency similar to the chat explainer feature; it is not a guarantee independent of the configured AI provider's own performance.

## Out of Scope

- Multiple named note sections or documents-within-documents; one note per document only.
- Rich formatting (headings, bold/italic, embedded images) beyond plain free-form text — a future enhancement if needed.
- Notes-to-article generation and article evaluation (future feature, platform baseline User Story 3).
- Multi-tab/multi-window conflict resolution for concurrent note edits (inherited from the platform baseline spec).
- Autonomous or scheduled AI note-taking of any kind (explicitly excluded by the platform constitution, Principle II).
