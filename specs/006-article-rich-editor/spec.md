# Feature Specification: Article Rich Editor

**Feature Branch**: `006-article-rich-editor`

**Created**: 2026-09-17

**Status**: Draft

**Input**: User description: "Convert Write into a full-fledged document/text editor with size, color, font, images, and titles. Use an open-source editor, restyle it to match the app." Follow-on: use the full article editor feature set (marks, lists, links, alignment, tables, find) while keeping the product chrome.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Format a draft like a document (Priority: P1)

The researcher opens Write and types in a document editor rather than a plain box. They can set block titles (title, heading, subheading), choose a font, change size, apply ink colors, and use the marks and structure they need in an article: bold/italic/underline/strike, lists, quotes, alignment, links, superscript/subscript, highlight, and tables. Formatting is visible while they type and is still there after a reload.

**Why this priority**: Write is already the project draft surface; a textarea or a thin formatting strip does not meet “full-fledged document editor.”

**Independent Test**: Open Write, apply a heading, a mark, a list, a link, and a color, reload, and confirm those choices remain.

**Acceptance Scenarios**:

1. **Given** Write is open, **When** the researcher types, **Then** they are editing a document canvas, not a single unformatted text box.
2. **Given** the cursor is in a paragraph, **When** they choose Title, Heading, or Subheading, **Then** that block becomes the matching title style.
3. **Given** a selection, **When** they pick a font, size, color, or text mark, **Then** the selection shows that choice.
4. **Given** they formatted the draft, **When** they leave Write and return, **Then** titles, marks, lists, links, and colors are still applied.

---

### User Story 2 - Place images and tables in the draft (Priority: P1)

The researcher inserts a figure from a file or by pasting, and can add a table for results. Both sit in the document flow, can be seen after reload, and do not require a separate gallery.

**Why this priority**: Figures and small result tables are part of a research draft.

**Independent Test**: Insert an image and a table, reload Write, and confirm both are still in the draft.

**Acceptance Scenarios**:

1. **Given** Write is open, **When** the researcher inserts an image from a file, **Then** it appears in the document.
2. **Given** they paste an image, **When** it is an accepted type and size, **Then** it is placed at the caret.
3. **Given** an image or table is in the draft, **When** they reload, **Then** it is still there.

---

### User Story 3 - AI actions still work on the formatted draft (Priority: P2)

Generate from notes, evaluate, and extend-a-selection still work. A draft produced from notes appears as readable titled sections in the editor. Evaluation reads the draft’s meaning, not the formatting markup. Extending still offers a suggestion to accept or discard.

**Why this priority**: Formatting must not break the Write AI loop already specified in research projects.

**Independent Test**: Generate from notes into the editor, evaluate, select a passage, extend, and accept.

**Acceptance Scenarios**:

1. **Given** project notes exist, **When** they generate an article, **Then** the editor shows titled sections they can keep formatting.
2. **Given** a formatted draft, **When** they evaluate, **Then** the report is based on the draft’s text.
3. **Given** they select a passage and extend, **Then** a suggestion is shown and is not mixed into the draft until they accept.

---

### Edge Cases

- What happens when the draft was saved as plain markdown before this editor? Write opens it as titled sections and body text, not as raw markup.
- What happens when an image is too large or not a picture? The insert is refused with a short message; the rest of the draft is unchanged.
- What happens while Generate or Extend is running? The editor stays readable and does not lose unsaved typing already persisted.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Write MUST present a document editor with titles (title / heading / subheading / body), font, size, color, undo/redo, text marks (bold, italic, underline, strike, inline code, highlight), lists (bullet, numbered, checklist), block quote, code block, alignment, links, superscript/subscript, tables, find/replace, and image insert.
- **FR-002**: Formatting, images, and tables MUST persist with the project article across reload.
- **FR-003**: The editor’s chrome MUST use the same visual language as the rest of the app (surfaces, teal researcher actions, no foreign editor skin).
- **FR-004**: Generate-from-notes, evaluate, and extend-selection MUST continue to work on the current draft.
- **FR-005**: Existing markdown drafts MUST open as readable document content.
- **FR-006**: AI-authored suggestions remain visually distinct until accepted (constitution Principle II).

### Key Entities

- **Article**: Unchanged project draft, now storing formatted document content (including images) rather than plain text only.

## Success Criteria *(mandatory)*

- **SC-001**: A researcher can apply title, marks, lists, links, font, size, and color without leaving Write.
- **SC-002**: An inserted image is still in the draft after a full page reload.
- **SC-003**: Generate, evaluate, and extend still complete their existing user-visible contracts.
