# Feature Specification: Document Ingestion, Viewer & Concept Explainer

**Feature Branch**: `002-document-ingestion-explainer`

**Created**: 2026-09-05

**Status**: Draft

**Input**: User description: "Build the first buildable slice of the Agentic AI Research platform (User Story 1 from the platform-wide baseline spec 001-agentic-research-platform): let a user upload a research paper, have it parsed and indexed, view it in an in-app viewer, select a passage, and receive a grounded AI explanation of it in a chat panel."

This feature realizes **User Story 1** of [specs/001-agentic-research-platform/spec.md](../001-agentic-research-platform/spec.md) as its own independently plannable, testable, and deployable slice. It is the platform's MVP: nothing else (notes, articles) is buildable or demonstrable without it. Notes editing, AI-extend, article generation/evaluation, and the concept-visualizer are explicitly out of scope here (see Out of Scope) and will be their own later feature specs.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Upload a paper into the library (Priority: P1)

A researcher uploads a PDF or Docx research paper. The system validates it, adds it to their persistent document library, and processes it in the background — parsing it to normalized text and indexing it for retrieval — while the researcher can see that it's still processing.

**Why this priority**: Nothing else in this feature (or the platform) works without a successfully ingested document. This is the true foundation and must work in isolation before viewing or chat can be tested.

**Independent Test**: Upload a valid PDF via the API/UI, confirm it appears in the library list with a "processing" status, and confirm it transitions to "ready" without any other feature being built yet — success is observable purely from the library list and status.

**Acceptance Scenarios**:

1. **Given** the researcher has a text-based PDF or Docx file under the size/page limit, **When** they upload it, **Then** it appears in their document library immediately with a "processing" status.
2. **Given** an uploaded document is processing, **When** processing completes successfully, **Then** its status updates to "ready" without requiring a page reload or manual refresh action beyond normal polling/UI update.
3. **Given** an uploaded document is corrupted, password-protected, or scanned/image-only (no extractable text), **When** processing runs, **Then** its status updates to "failed" with a specific, human-readable reason.
4. **Given** an uploaded file exceeds 100 pages or 20MB, **When** the researcher attempts the upload, **Then** it is rejected immediately with a message stating which limit was exceeded, and it never appears in the library.

---

### User Story 2 - Read the paper and select a passage (Priority: P2)

The researcher opens a "ready" document from their library in an in-app viewer that displays it in reading order. They highlight a sentence or phrase they don't understand, and that exact text is automatically placed into a chat input, ready to submit — no retyping.

**Why this priority**: This is the interaction that makes the platform better than reading a PDF in any generic viewer, but it only matters once Story 1 guarantees there's something ready to view — hence P2.

**Independent Test**: With a "ready" document (its ingested content can be a fixture/seed for this test, independent of Story 1's own pipeline), open it in the viewer, select a span of text, and confirm the chat input's value equals that exact text with no manual step.

**Acceptance Scenarios**:

1. **Given** a "ready" document is open in the viewer, **When** the researcher selects a contiguous span of text, **Then** the chat input is populated with exactly that text.
2. **Given** the researcher selects text that spans a figure, table, or page break, **When** the selection completes, **Then** the system captures whatever text is selectable without erroring or blocking the chat input.
3. **Given** a document is still "processing" (not yet "ready"), **When** the researcher tries to open it, **Then** the UI clearly shows it is still processing rather than showing a broken or empty viewer.

---

### User Story 3 - Ask about the selection and get a grounded explanation (Priority: P3)

The researcher submits their question (the auto-populated selection, or a freely typed question) to the chat panel and receives an explanation that is grounded in the actual content of the open document, not a generic answer, with the exchange saved to that document's chat history.

**Why this priority**: This is the payoff of the whole feature, but it depends on Story 1 (an indexed document to ground answers in) and Story 2 (the selection-to-chat handoff), so it is correctly last.

**Independent Test**: Against a "ready," indexed document, submit a question referencing content known to be in the document, and confirm the returned explanation is topically consistent with that content and is retrievable afterward from the document's chat history.

**Acceptance Scenarios**:

1. **Given** a "ready" document and a submitted question (with or without a selected passage), **When** the explainer responds, **Then** the explanation is topically grounded in that document's content.
2. **Given** two different "ready" documents exist in the library, **When** the researcher asks a question while one specific document is open, **Then** the explanation is grounded only in that open document, never mixing in another document's content.
3. **Given** a submitted question, **When** the underlying request fails or times out, **Then** the chat shows a clear inline error with a manual retry action, and the original question text is preserved (not cleared).
4. **Given** an explanation has been returned, **When** the researcher reopens the document later, **Then** that question and answer are still visible in the chat history.

---

### Edge Cases

- What happens when a PDF fails to parse (scanned/image-only, corrupted, or password-protected)? → Story 1, Acceptance Scenario 3: status becomes "failed" with a specific reason.
- What happens when an upload exceeds 100 pages or 20MB? → Story 1, Acceptance Scenario 4: rejected immediately, never enters the library.
- What happens when a text selection spans a figure, table, or page break? → Story 2, Acceptance Scenario 2: degrade gracefully, take what's selectable.
- What happens when the researcher asks a question with no text selected (freeform chat)? The explainer still answers using the open document's index as context.
- What happens when multiple documents exist in the library? Every chat request is grounded only in the currently open document (Story 3, Acceptance Scenario 2) — never a mix.
- What happens when the explainer's underlying request fails or times out? Inline chat error + manual retry, question preserved (Story 3, Acceptance Scenario 3).
- What happens if the researcher navigates away mid-ingestion and comes back later? The document's status must still be accurately reported (processing/ready/failed), not reset or lost.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST accept PDF and Docx file uploads, validate file size (≤20MB) and page count (≤100 pages) before accepting, and reject oversized files immediately with a message naming the exceeded limit.
- **FR-002**: System MUST add every accepted upload to a persistent, per-user document library with a visible status of "processing," "ready," or "failed."
- **FR-003**: System MUST convert an accepted document to a normalized text representation and generate/store retrievable embeddings for it, scoped to that document, without blocking the upload request (processing happens asynchronously).
- **FR-004**: System MUST report a specific, human-readable failure reason when a document cannot be parsed (corrupted, password-protected, or no extractable text), and set its status to "failed."
- **FR-005**: System MUST let the researcher list their document library and see each document's current status.
- **FR-006**: System MUST present a "ready" document in an in-app viewer that preserves reading order sufficiently for arbitrary text selection.
- **FR-007**: System MUST, when the researcher selects text in the viewer, place that exact selected text into the chat input automatically, with no manual retyping.
- **FR-008**: System MUST accept a chat question (with or without a selected passage) and return an explanation grounded in the open document's indexed content, retrieving relevant context before generating the response.
- **FR-009**: System MUST scope every chat request and response to the single currently-open document, never retrieving or blending content from a different document in the library.
- **FR-010**: System MUST persist each chat exchange (question + answer) so it remains visible when the researcher returns to that document later.
- **FR-011**: System MUST show a clear inline error with a manual retry action when a chat request fails or times out, and MUST preserve the researcher's original question text rather than clearing it.
- **FR-012**: System MUST keep the AI/embedding provider swappable via configuration only, with no code changes required to switch providers (inherited from platform constitution Principle III).

### Key Entities

- **Document**: One uploaded paper in the library. Attributes: title, source filename, file size, page count, status (processing/ready/failed), failure reason (if any), normalized text reference, created/last-opened timestamps.
- **Chunk**: A segment of a Document's normalized text with its retrievable embedding and a locator (page/heading) back to its position in the source, used to ground explanations.
- **ChatTurn**: One question/answer exchange scoped to a Document: the question, an optional selected-passage snippet, the answer (or failure state), and which Chunks the answer drew on.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A researcher can go from starting an upload to receiving their first grounded chat explanation in under 2 minutes for a typical document (<30 pages), including processing time.
- **SC-002**: Selecting text in the viewer populates the chat input with the exact selected text, with no manual retyping, 100% of the time for text-based (non-scanned) documents.
- **SC-003**: At least 90% of returned explanations, when spot-checked, reference content that actually exists in the open document (no fabricated citations to content not present in it).
- **SC-004**: 100% of oversized (>100 pages or >20MB) upload attempts are rejected before entering the library, with a message identifying the exceeded limit.
- **SC-005**: 100% of documents that fail to parse reach a "failed" status with a human-readable reason within a reasonable processing timeout, rather than remaining stuck "processing" indefinitely.
- **SC-006**: Chat history for a document survives navigating away and returning, with zero reported loss of prior questions/answers.

## Assumptions

- This feature builds directly on the architecture already established in [specs/001-agentic-research-platform/plan.md](../001-agentic-research-platform/plan.md) (monorepo structure, provider abstraction, Postgres/Qdrant schema) rather than re-deciding those choices.
- Single user, local-first, no accounts (per platform constitution Principle V) — "the researcher's library" means the one local user's library, not a multi-tenant concept.
- Source documents are primarily text-based, digitally-native PDF/Docx; OCR of scanned/image-only documents is out of scope (they simply fail ingestion with a clear reason, per FR-004).
- "Reasonable processing timeout" in SC-005 is an operational parameter to be set during planning (e.g., a few minutes for a 100-page document), not a user-facing configuration.

## Out of Scope

- The notes editor, AI-extend-a-note action, and all note persistence (future feature: notes editor slice of platform spec 001).
- Notes-to-article generation and article evaluation (future feature: article generation slice).
- The concept-visualizer / diagram generation capability (FR-006 of the platform spec) — this feature covers text explanation only; visualization is a separate, later increment.
- OCR of scanned/image-only documents.
- Multi-user accounts, authentication, or per-user data isolation.
