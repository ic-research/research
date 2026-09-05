# Feature Specification: Agentic AI Research Platform

**Feature Branch**: `001-agentic-research-platform`

**Created**: 2026-09-05

**Status**: Draft

**Input**: User description: "Create an Agentic AI Research platform that helps read a research paper, select text to explain in a chat window, and write notes to compile into an article in the end. Ingest PDFs into a vector store; select a PDF snippet in the viewer to auto-populate a chat input; an agent explains the concept; a separate notes editor for manual notes (AI can extend a selected note section on request, but does not take notes autonomously); a notes-to-article agent turns notes/visualizations/demos into a draft article; an article evaluation agent reviews the draft."

This is the **platform-wide baseline spec**: it establishes the full scope and shared vocabulary across all three objectives (read & learn, take notes, write articles). Individual feature slices below will each get their own `specs/NNN-.../spec.md` for detailed `/speckit-plan` → `/speckit-tasks` work; this document is the source of truth they must stay consistent with.

## Clarifications

### Session 2026-09-05

- Q: What output format should the concept-visualizer agent produce? → A: Mermaid/diagram markup (flowcharts, sequence/concept diagrams) rendered client-side.
- Q: Does the platform manage a persistent library of multiple documents, or one active document at a time? → A: Persistent library — the user can ingest many documents, see a list, and switch between them; notes/chat/articles are always scoped to a selected document.
- Q: What is the maximum document size the platform must reliably ingest? → A: 100 pages / 20MB per document.
- Q: When a concept-explainer LLM call fails or times out mid-chat, what should the user see? → A: An inline chat error message with a manual retry action; the original question is preserved in the input, not lost.
- Q: How should the system handle the same document's notes being edited in two browser tabs/windows at once? → A: Out of scope for this baseline — single-tab editing is the supported flow; multi-tab behavior is undefined/last-write-wins.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Ingest a paper and ask about a selected passage (Priority: P1)

A researcher uploads a PDF (or Docx) research paper. The system parses and indexes it. The researcher opens it in a built-in viewer, highlights a confusing sentence or term, and the highlighted text automatically appears in a chat input. They submit it and receive a grounded explanation of that concept, informed by the paper's own content (via the vector store) rather than a generic answer.

**Why this priority**: This is the entry point of the whole product — without ingestion + explainable reading, there is nothing to take notes on or write an article from. It is the smallest slice that already delivers standalone value (a better way to read a paper).

**Independent Test**: Upload one PDF, wait for indexing to complete, open the viewer, select a sentence, confirm it appears in the chat input, submit, and confirm a relevant, on-topic explanation is returned within an acceptable wait time.

**Acceptance Scenarios**:

1. **Given** a PDF has finished ingesting, **When** the user selects a span of text in the viewer, **Then** that exact text appears in the chat input box without the user retyping it.
2. **Given** a selected passage has been submitted to chat, **When** the explainer agent responds, **Then** the response references or is consistent with content actually present in the ingested paper (not an unrelated generic answer).
3. **Given** a paper is still being ingested/indexed, **When** the user tries to select text or chat, **Then** the UI clearly indicates ingestion is in progress rather than silently failing or returning an empty/irrelevant answer.

---

### User Story 2 - Take and organize manual notes alongside reading (Priority: P2)

While reading and chatting about the paper, the researcher writes their own notes in a separate notes editor pane, organized by section or free-form. Notes persist across sessions. At any point, they can select a portion of their own note and ask the AI to extend/elaborate that specific passage; the AI-added text is clearly marked as AI-authored and only becomes part of the note once the user accepts it.

**Why this priority**: Notes are the durable output of the reading session and the raw input to the article stage; this must work reliably before article generation is useful, but the platform is still valuable with just Story 1 if this were missing, so it ranks below ingestion+explain.

**Independent Test**: With no AI involved at all, create a note, edit it, close and reopen the app, and confirm the note persisted unchanged. Separately, select a note passage, request an AI extension, and confirm the suggested text is visually distinct and only merges into the note after explicit acceptance.

**Acceptance Scenarios**:

1. **Given** the notes editor is open, **When** the user types and stops typing, **Then** the note content is saved without requiring a manual "save" action and without data loss on refresh/restart.
2. **Given** the user has NOT requested any AI action, **When** any amount of time passes, **Then** no AI-generated content appears anywhere in their notes (notes are never auto-written).
3. **Given** the user selects a passage in their note and requests an extension, **When** the AI returns suggested text, **Then** it is shown as a proposal distinct from the user's own text, and the user can accept, edit, or discard it.

---

### User Story 3 - Generate and evaluate a draft article from notes (Priority: P3)

Once satisfied with their notes (and any visualizations/interactive demos created during reading), the researcher requests an article draft. The notes-to-article agent produces a coherent blog-post-style draft grounded in the notes' actual content. A second, separate evaluation agent reviews the draft against the source notes (coverage, accuracy, clarity) and surfaces its assessment before the researcher finalizes anything.

**Why this priority**: This is the payoff feature, but it is meaningless without Story 1 (source material/understanding) and Story 2 (curated notes as input), so it is correctly built last.

**Independent Test**: With a set of pre-existing notes (no live ingestion needed), trigger "generate article," confirm a structured draft is produced referencing note content, then confirm the evaluation agent's report identifies at least whether each major note topic is represented in the draft.

**Acceptance Scenarios**:

1. **Given** the researcher has one or more saved notes for a paper, **When** they request an article draft, **Then** the system produces a structured draft (title + sections) whose content traces back to the notes rather than introducing unrelated material.
2. **Given** a draft article has been generated, **When** the evaluation agent runs, **Then** it returns a report identifying gaps (note topics missing from the draft) or issues (claims in the draft not supported by the notes).
3. **Given** an evaluation report has flagged an issue, **When** the researcher asks the agent to extend/revise a specific section, **Then** only that section is regenerated/extended, not the whole article.

---

### Edge Cases

- What happens when a PDF fails to parse (scanned/image-only PDF, corrupted file, password-protected file)? The user must get a clear, specific failure reason, not a silent empty index.
- What happens when an uploaded document exceeds the supported size limit (100 pages / 20MB)? The system MUST reject it with a clear message stating the limit, rather than attempting a slow or partial ingestion.
- What happens when the user selects text that spans a figure, table, or page break? The system should degrade gracefully (e.g., take the selectable text it can extract) rather than erroring the whole chat flow.
- What happens when the user asks a question with no selected text (freeform chat)? The explainer agent should still answer using the paper's index as context, not just a selected snippet.
- What happens when two ingested papers are open/relevant at once? The explainer must ground its answer in the correct paper's index, not mix sources silently.
- What happens when the user requests an article draft with zero notes yet? The system should refuse with a clear message rather than fabricating content from nothing.
- What happens when the AI-extend or article-generation call fails or times out? The user's existing note/notes must remain untouched and unlost.
- What happens when a concept-explainer chat request fails or times out? The system MUST show an inline chat error with a manual retry action, preserving the user's original question rather than requiring them to retype it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST accept PDF and Docx research documents as input and convert them to a normalized text/markdown representation before further processing.
- **FR-002**: System MUST chunk normalized document text and generate embeddings for each chunk, storing them in a vector store keyed by source document so retrieval can be scoped per document.
- **FR-003**: System MUST present the ingested document in an in-app viewer that preserves reading order/layout well enough for the user to select arbitrary passages of text.
- **FR-004**: System MUST, when the user selects text in the viewer, automatically place that selected text into the chat input without additional manual steps.
- **FR-005**: System MUST provide a concept-explainer capability that, given a user's question (with or without a selected passage), retrieves relevant context from the document's vector store and returns an explanation grounded in that context.
- **FR-006**: System MUST provide a concept-visualizer capability that, on user request from the chat context, produces a diagram as Mermaid (or equivalent client-renderable diagram) markup rather than a generated image or interactive widget.
- **FR-007**: System MUST provide a separate notes editor, independent of the chat panel, where the user manually writes and edits free-form notes tied to a document.
- **FR-008**: System MUST persist notes durably and automatically (no explicit "save" step required) so no user-authored content is lost across sessions.
- **FR-009**: System MUST NOT write, modify, or append to a user's notes autonomously; any AI-authored addition to notes MUST originate from an explicit user-triggered action scoped to a user-selected portion of the note.
- **FR-010**: System MUST visually distinguish AI-proposed note text from user-authored note text until the user explicitly accepts it into the note.
- **FR-011**: System MUST provide a notes-to-article capability that, given the user's notes for a document (and any associated visualizations/interactive demos), produces a structured draft article grounded in that note content.
- **FR-012**: System MUST provide an article-evaluation capability that reviews a generated draft against the source notes and reports coverage gaps and/or unsupported claims before the article is treated as final.
- **FR-013**: System MUST allow the user to request a targeted revision/extension of a specific article section rather than only full-article regeneration.
- **FR-014**: System MUST surface clear, specific error states for ingestion failures (unparseable/corrupted/password-protected documents) rather than failing silently.
- **FR-015**: System MUST scope every AI response (explainer, visualizer, article generator, evaluator) to the correct source document's data when multiple documents exist, never silently mixing context across documents.
- **FR-016**: System MUST refuse (with a clear message) to generate an article when no notes exist yet for the target document.
- **FR-017**: System's AI/embedding provider MUST be swappable via configuration without changing application code (per constitution Principle III).
- **FR-018**: System MUST maintain a persistent library of all ingested documents, letting the user see a list of past documents and switch which one is active; all chat, notes, and article actions operate on the currently selected document.
- **FR-019**: System MUST show a clear inline error with a manual retry action when a concept-explainer chat request fails or times out, preserving the user's original question so it is not lost.

### Key Entities

- **Document**: An ingested paper/article/book (PDF or Docx), one entry in the user's persistent library. Attributes: title, source file, ingestion status, normalized text/markdown reference, chunk/embedding references in the vector store, created/last-opened timestamps (for library listing/ordering).
- **Chunk**: A segment of a Document's normalized text with its embedding vector and a pointer back to its position in the source Document (for grounding/citation).
- **Note**: User-authored content tied to a Document. Attributes: content (rich text/markdown), section/ordering, timestamps, revision history sufficient to distinguish user-authored vs. AI-proposed-then-accepted spans.
- **ChatTurn**: A single exchange in the concept-explainer chat: the input (free text and/or a selected passage), the Document it's scoped to, and the agent's response.
- **Visualization**: An AI-generated diagram (Mermaid/diagram markup, per Clarifications) associated with a ChatTurn or Note, referenced by the article generator as source material.
- **Article**: A generated draft tied to one Document's Notes (+ Visualizations). Attributes: title, sections, generation timestamp, status (draft/evaluated/finalized), and a link to its latest EvaluationReport.
- **EvaluationReport**: Output of the article-evaluation agent for a specific Article draft: coverage gaps, unsupported-claim flags, overall assessment.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can go from uploading a paper to receiving their first grounded chat explanation in under 2 minutes for a typical (<30 page) paper, including ingestion time.
- **SC-002**: Selecting text in the viewer populates the chat input with the exact selected text with no manual retyping, 100% of the time for text-based (non-scanned) PDFs.
- **SC-003**: At least 90% of explainer responses, when spot-checked, correctly reference content that actually exists in the source document (no hallucinated citations to content not in the paper).
- **SC-004**: Zero data loss incidents: no reported case of user-authored note content being overwritten or lost by an AI action.
- **SC-005**: A user with an existing set of notes can produce a first article draft in under 1 minute of processing time, with every major note topic represented in the draft or explicitly flagged as omitted by the evaluation report.
- **SC-006**: Switching the configured LLM or embedding provider requires changing configuration only — zero application/agent code changes — verified at least once during initial platform build-out.
- **SC-007**: The system reliably ingests documents up to 100 pages / 20MB; documents beyond that limit are rejected with a clear message rather than timing out or silently truncating.

## Assumptions

- Single user, local-first deployment: no accounts, auth, or multi-tenant data isolation in this phase (per constitution Principle V).
- The user reviews and accepts/rejects all AI-authored content; nothing described here runs as an unattended/background agent.
- Source documents are primarily text-based, digitally-native PDFs/Docx; OCR for scanned/image-only PDFs is out of scope for this baseline spec unless a later feature spec adds it explicitly.
- "Interactive demos" referenced for article generation are whatever lightweight artifacts the user has created/saved during their session (e.g., an embedded visualization); building a full interactive-demo authoring tool is out of scope here and would be its own future spec.
- Article export format (Markdown file, HTML, publish-to-platform, etc.) is left open for the notes-to-article feature spec to decide; this baseline only requires a structured draft to exist within the app.

## Out of Scope

- Multi-user accounts, authentication, authorization, or per-user data isolation.
- Autonomous/background note-taking or any AI action not explicitly triggered by the user for a specific, user-selected scope.
- OCR of scanned/image-only documents (unless added later as its own spec).
- Publishing/distribution integrations (e.g., posting the generated article directly to an external blogging platform).
- Multi-tab/multi-window conflict resolution for concurrent note edits: single-tab editing is the supported flow; if the same document's notes are open in two tabs at once, behavior is undefined (last-write-wins), not guaranteed conflict-free.
