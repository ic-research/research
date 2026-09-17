# Feature Specification: Research Projects

**Feature Branch**: `005-research-projects`

**Created**: 2026-09-17

**Status**: Draft

**Input**: User description: "Regroup the research desk around projects instead of single papers. A project holds many papers. Notes, chat, and Write belong to the project. Highlights stay on a paper. Research and Write are the two screens inside a project. Write is a freeform editor with AI help. Existing papers each become their own project. Chat is one thread per project. Adding a quote from a paper appends the quote only. Every paper lives in a project; empty projects are allowed."

This feature replaces the paper-as-root library with a project-as-root workspace. It consumes papers, notes, chat, and article drafting from specs 002–004 and re-scopes those objects so a researcher can work across several papers in one place.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Open a project and work across its papers (Priority: P1)

The researcher’s desk lists projects, not isolated papers. They open a project into a Research screen: the papers in that project, the PDF of the one they are reading, a project chat, and project notes. They can add more papers to the same project. Highlights they paint on a PDF stay on that paper.

**Why this priority**: Without a project as the unit of work, the rest of the regroup (shared notes, shared chat, shared Write) has nowhere to live.

**Independent Test**: Create a project, add two papers, open Research, switch between papers, and confirm notes and chat stay with the project while highlights follow the open paper.

**Acceptance Scenarios**:

1. **Given** the library already has papers and no projects, **When** the researcher next opens the desk, **Then** each existing paper appears as its own one-paper project rather than being merged together.
2. **Given** the desk is empty, **When** the researcher creates a project, **Then** they can open it before any paper is added.
3. **Given** a project is open, **When** the researcher adds a paper, **Then** that paper belongs to the project and cannot exist outside a project.
4. **Given** a project has several papers, **When** the researcher opens one and paints highlighter marks, **Then** those marks reappear only on that paper after reload, not on the others.
5. **Given** a project has papers, **When** the researcher removes one paper, **Then** the project, its notes, its chat, and its article remain; only that paper’s file, index, and highlights are gone.

---

### User Story 2 - One project chat and one project notebook (Priority: P1)

While reading any paper in a project, the researcher talks to one chat thread for the whole project and writes one notebook for the whole project. Chat answers may draw on any indexed paper in the project, with extra weight on the paper currently open. Selecting text on a PDF can send that text to chat or append the quote — and only the quote — to the project notes.

**Why this priority**: Shared notes and chat are the reason to group papers; without them the project is only a folder.

**Independent Test**: In a two-paper project, add a note while reading paper A, switch to paper B, and confirm the same notebook is there. Ask a question in chat and confirm the thread is the same on both papers.

**Acceptance Scenarios**:

1. **Given** a project with two papers, **When** the researcher writes notes while reading either paper, **Then** they are editing the same notebook.
2. **Given** a project chat already has turns from paper A, **When** the researcher opens paper B, **Then** they see the same thread, not a second empty one.
3. **Given** at least one paper in the project is indexed, **When** the researcher asks a question, **Then** the answer may use passages from any indexed paper in the project, preferring the paper currently open.
4. **Given** no paper in the project is indexed yet, **When** the researcher tries to chat, **Then** the system refuses clearly rather than answering from nothing.
5. **Given** the researcher selects a passage on a PDF and chooses Add to notes, **Then** the notes gain that quote as plain text, with no paper title or other stamp prepended.

---

### User Story 3 - Write in a freeform editor with AI help (Priority: P2)

The researcher opens Write for the project and gets a full-width editor for the project’s article — they can type freely, and the text saves as they go. They can ask AI to draft from the project notes, evaluate the current draft against those notes, or extend a selected passage. AI text is offered separately until they accept it, except for an explicit “draft from notes” action which replaces the draft they asked to regenerate.

**Why this priority**: Write is the second screen of the project, but Research (stories 1–2) already delivers a usable multi-paper desk.

**Independent Test**: Open Write on a project with notes, type in the editor, reload and see the same text, then request a draft from notes and an evaluation.

**Acceptance Scenarios**:

1. **Given** a project is open, **When** the researcher opens Write, **Then** they get a freeform editor for that project’s article, not a per-paper draft.
2. **Given** the researcher types in the editor, **When** they leave and return, **Then** the text is still there.
3. **Given** the project has notes, **When** the researcher asks for a draft from notes, **Then** the editor is filled with a saved draft grounded in those notes.
4. **Given** the project has no notes, **When** they ask for a draft from notes, **Then** the system refuses and tells them to write notes first.
5. **Given** a draft exists, **When** they request an evaluation, **Then** they see coverage gaps and unsupported claims relative to the project notes, and a later edit or new draft marks that evaluation as out of date.
6. **Given** they select a passage in the article and ask for an extension, **Then** a suggestion is shown for accept or discard and is not mixed into the article until they accept.

---

### Edge Cases

- What happens when a project has no papers? Research shows an empty-paper state; notes and Write still work; chat stays unavailable until at least one paper is indexed.
- What happens when some papers are still indexing? The researcher can read those files, take notes, and chat against the papers that are already indexed.
- What happens when the last paper is removed from a project? The project remains, with its notes, chat, and article intact.
- What happens when a project is deleted? Its papers, highlights, notes, chat, and article are removed with it.
- What happens when existing papers are migrated? Each paper becomes its own project titled from that paper; that paper’s notes, chat, and article move with it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST treat a project as the unit of the library: the desk lists projects, and Research and Write open inside a project.
- **FR-002**: System MUST allow a project to contain zero or more papers, and MUST require every paper to belong to exactly one project.
- **FR-003**: System MUST migrate each existing paper into its own project, carrying that paper’s notes, chat, article, and highlights with it.
- **FR-004**: System MUST keep highlighter marks scoped to a single paper.
- **FR-005**: System MUST keep one notebook per project, shared across that project’s papers.
- **FR-006**: System MUST keep one chat thread per project, shared across that project’s papers.
- **FR-007**: System MUST retrieve chat context from every indexed paper in the project, giving extra weight to the paper currently open.
- **FR-008**: System MUST refuse chat when the project has no indexed paper.
- **FR-009**: System MUST append only the selected quote when adding PDF text to notes (no paper-title stamp).
- **FR-010**: System MUST keep one article per project, edited in a freeform Write editor that persists the researcher’s typing.
- **FR-011**: System MUST generate a draft from the project’s notes only on explicit request, and MUST refuse when notes are empty.
- **FR-012**: System MUST evaluate the current article against the project’s notes on explicit request, and MUST mark a prior evaluation as out of date after the article changes.
- **FR-013**: System MUST offer AI extensions to a selected article passage as accept-or-discard suggestions, without writing them into the article until accepted.
- **FR-014**: System MUST leave notes, chat, and the article in place when a paper is removed from a project, deleting only that paper’s file, search index, and highlights.
- **FR-015**: System MUST remove a project’s papers, notes, chat, article, and highlights when the project itself is deleted.

### Key Entities

- **Project**: A named research workspace. Holds papers, one notebook, one chat thread, and one article. May be empty.
- **Paper**: An uploaded document that always belongs to one project. Has its own file, ingestion status, search index, and highlighter marks.
- **Project note**: The researcher’s freeform notebook for a project.
- **Project chat turn**: One exchange in the project’s single thread; may name the paper that was open when it was asked.
- **Project article**: The project’s current draft, edited as freeform text, optionally filled or checked by AI.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After migration, every previously uploaded paper is reachable as a project on the desk, with its notes and article still attached.
- **SC-002**: A researcher can add a second paper to a project and switch between the two PDFs without losing the project notebook or chat thread.
- **SC-003**: Highlighter marks painted on one paper do not appear on another paper in the same project after reload.
- **SC-004**: Add-to-notes from a PDF appends the selected quote only — no extra heading or paper name.
- **SC-005**: Write persists typed text across reload, and a notes-to-draft request either fills the editor or clearly refuses when notes are empty.
- **SC-006**: Removing a paper does not delete the project’s notes, chat, or article.

## Assumptions

- Existing one-paper libraries should not be concatenated into a single project; each paper becomes its own starting project.
- Empty projects are allowed so a researcher can name a workspace before uploading.
- Desktop layout only; making the site responsive is out of scope for this feature.
- Generate-from-notes still replaces the current draft in place (one article per project), matching the prior article behavior, because the researcher asked for that draft explicitly.
- Chat retrieval across papers uses the existing explainer agent with a broader filter, not a new agent.
- Article selection-extend reuses the existing note-extender agent rather than introducing a third writing agent.
