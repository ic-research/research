# Feature Specification: Article Export

**Feature Branch**: `008-article-export`

**Created**: 2026-09-26

**Status**: Draft

**Input**: User description: "The researcher needs to get their article out of the app. Export to PDF, Docx, and Markdown from the Write editor closes the write-to-publish loop." Retroactive spec: implementation already exists on disk (uncommitted); this document describes what was built so it can be reviewed against the project's spec-driven process before it's committed.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Download the draft as Markdown or Word (Priority: P1)

The researcher has a draft in Write and wants a file they can hand to someone else, paste elsewhere, or archive outside the app. They open an Export menu and choose Markdown or Word (.docx); the file downloads immediately with the article's formatting (headings, lists, links, bold/italic, tables, images) carried over.

**Why this priority**: This is the actual "publish" step — without it, a finished draft is stuck inside the app.

**Independent Test**: Generate or write a draft with headings, a list, a link, and bold text; export to Markdown; export to Docx; open both and confirm the formatting survived.

**Acceptance Scenarios**:

1. **Given** a draft with a title and body, **When** the researcher chooses "Markdown (.md)" from Export, **Then** a `.md` file downloads whose first line is `# <title>` and whose body reflects the draft's headings, lists, links, and emphasis as Markdown syntax.
2. **Given** the same draft, **When** they choose "Word (.docx)", **Then** a `.docx` file downloads that opens in Word/LibreOffice with the title as a document heading and the draft's headings, lists, and emphasis preserved as native Word styles.
3. **Given** an empty or unsaved draft, **When** they export, **Then** the export still produces a valid (if minimal) file rather than failing.

---

### User Story 2 - Produce a PDF for printing or sharing (Priority: P1)

The researcher wants a PDF of the draft — the format most expected for sharing a finished piece of writing. They choose "PDF (Print)" from the same Export menu; the browser's print dialog opens showing only the article (no app chrome — no sidebar, navbar, toolbar, or buttons), styled for a printed page, so choosing "Save as PDF" there produces a clean document.

**Why this priority**: PDF is the most commonly expected export format for a written article, on par with Markdown/Docx.

**Independent Test**: Open a draft, choose "PDF (Print)", confirm the print preview shows only the article content on a white page, then save it as a PDF and confirm the app chrome is absent from the result.

**Acceptance Scenarios**:

1. **Given** a draft is open in Write, **When** the researcher chooses "PDF (Print)", **Then** the browser's native print dialog opens.
2. **Given** the print dialog is open, **When** they view the preview, **Then** the navbar, sidebar, tab strip, and every button are hidden, and the article renders on a white background in a serif print typeface with page margins.
3. **Given** they save the print output as a PDF, **When** they open the resulting file, **Then** it contains the article's title and formatted body and nothing from the app's interface chrome.

**Deviation from the original plan**: the plan called for server-side PDF generation (`weasyprint`) returning a downloadable file, matching the one-click behavior of Markdown/Docx. This was built instead as a client-side `window.print()` flow with a dedicated print stylesheet — no new backend dependency, at the cost of requiring the researcher to go through the browser's print dialog (and choose "Save as PDF") rather than getting an instant download. This trade-off was deliberately chosen and confirmed with the project owner rather than corrected to match the original plan.

---

### Edge Cases

- What happens when the draft contains an image? Markdown export keeps it as an image reference (`![alt](src)`); Docx export inserts a placeholder line (`[Image: <alt>]`) rather than embedding the binary, since the source is a data URL the converter does not decode; PDF (print) renders the image directly since it's real DOM content.
- What happens when the article has no title? The exported filename falls back to `article.<ext>`, and Markdown/Docx omit the title heading.
- What happens when the export request fails (network/server error)? The researcher sees an error toast ("Export failed.") and the draft itself is untouched.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Write MUST offer an Export action from the same toolbar as Generate/Extend/Evaluate, with Markdown, Word (.docx), and PDF (Print) as separate choices in a dropdown.
- **FR-002**: Markdown and Docx exports MUST be produced server-side from the article's stored HTML content and returned as a downloadable file (`Content-Disposition: attachment`), preserving headings, paragraphs, bold/italic/strikethrough, inline code, code blocks, links, ordered/unordered lists, blockquotes, and tables.
- **FR-003**: PDF export MUST use the browser's print flow (`window.print()`) against a dedicated print stylesheet that hides all app chrome (navigation, tabs, toolbars, buttons) and renders only the article title and body.
- **FR-004**: Export MUST be disabled (or a no-op) when there is no draft content yet, matching the disabled-state pattern already used by Evaluate.
- **FR-005**: A failed Markdown/Docx export MUST surface a toast error and MUST NOT alter the draft.

### Key Entities

- **Article**: Unchanged — export reads `article.content` (HTML) and `article.title`; no new persisted fields.

## Success Criteria *(mandatory)*

- **SC-001**: A researcher can go from a finished draft to a `.md` file, a `.docx` file, or a printed/saved PDF without leaving Write.
- **SC-002**: Exported Markdown and Docx files preserve the draft's structural formatting (headings, lists, links, emphasis, tables).
- **SC-003**: The PDF print view contains only the article content — no interface chrome.
