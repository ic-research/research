# Feature Specification: Article Generation & Evaluation

**Feature Branch**: `004-article-generation`

**Created**: 2026-09-05

**Status**: Draft

**Input**: User description: "Build the article generation feature (User Story 3 from the platform baseline spec 001): a notes-to-article agent that turns a document's notes into a structured draft article, an article-evaluation agent that reviews the draft against the source notes and surfaces coverage gaps or unsupported claims, and the ability to request a targeted revision of a single section rather than only full regeneration."

This feature realizes **User Story 3** of [specs/001-agentic-research-platform/spec.md](../001-agentic-research-platform/spec.md), the platform's final baseline story. It consumes the notes produced by [specs/003-notes-editor](../003-notes-editor/spec.md) for a document already read via [specs/002-document-ingestion-explainer](../002-document-ingestion-explainer/spec.md) — this is the payoff stage of the three-objective platform (read & learn → take notes → write an article).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Generate a first draft from my notes (Priority: P1)

Having written notes while reading a paper, the researcher asks the platform to turn those notes into a draft article. They get back a structured draft — a title and ordered sections — whose content traces back to what they actually wrote, not invented material.

**Why this priority**: This is the entire point of the feature and the platform's final payoff. Nothing else here matters if a coherent, faithful draft can't be produced first.

**Independent Test**: With a document that has non-empty notes, request a draft and confirm a structured (titled, sectioned) article comes back whose content is recognizably drawn from those notes, with no request for evaluation or revision involved.

**Acceptance Scenarios**:

1. **Given** a document has one or more notes with real content, **When** the researcher requests an article, **Then** they receive a draft with a title and one or more sections, each with a heading and body content.
2. **Given** a document has no notes yet, **When** the researcher requests an article, **Then** the system refuses with a clear message telling them to write notes first, rather than fabricating a draft from nothing.
3. **Given** a draft has been generated, **When** the researcher looks at it later, **Then** it is still there — a generated draft is saved, not a one-time response they must copy elsewhere immediately.
4. **Given** the researcher already has a draft for a document, **When** they request generation again, **Then** they get a new draft that replaces the old one, not a growing pile of drafts to manage.

---

### User Story 2 - Check the draft against my notes (Priority: P2)

Before trusting a generated draft, the researcher asks for it to be checked against their own notes. They get back a plain assessment: which of their note topics made it into the draft, which didn't, and whether anything in the draft doesn't actually trace back to what they wrote.

**Why this priority**: A draft is only trustworthy once its faithfulness is checkable — this is what turns "AI wrote something" into "AI wrote something I can verify," a direct expression of the platform's human-stays-in-control principle. It depends on Story 1 producing a draft to check, so it is correctly second.

**Independent Test**: With an existing draft and its source notes, request an evaluation and confirm the response identifies, in plain terms, at least whether each major note topic appears in the draft and whether any draft content lacks support in the notes.

**Acceptance Scenarios**:

1. **Given** a saved draft exists for a document, **When** the researcher requests an evaluation, **Then** they receive a report listing any note topics missing from the draft and any draft statements not supported by the notes.
2. **Given** an evaluation finds no issues, **When** the researcher views the report, **Then** it clearly says so rather than returning an empty or ambiguous result.
3. **Given** no draft exists yet for a document, **When** the researcher requests an evaluation, **Then** the system tells them to generate a draft first rather than failing unclearly.
4. **Given** the researcher regenerates or revises the draft after an evaluation, **When** they view the draft, **Then** the earlier evaluation is clearly marked as being about a previous version, not silently presented as still current.

---

### User Story 3 - Fix just one section instead of starting over (Priority: P3)

After seeing an evaluation (or just their own read of the draft), the researcher wants one section improved — expanded, corrected, or rewritten — without losing everything else they already liked about the draft.

**Why this priority**: This makes the feature practical to actually use — full regeneration for every tweak would be frustrating and wasteful — but it is a refinement on top of Stories 1 and 2, not something needed for the feature to deliver initial value.

**Independent Test**: With an existing draft, request a revision of one named section (optionally with an instruction like "expand this"), and confirm only that section's content changes while every other section stays exactly as it was.

**Acceptance Scenarios**:

1. **Given** a draft has multiple sections, **When** the researcher requests a revision of one specific section, **Then** only that section's content changes; every other section is untouched.
2. **Given** the researcher provides a specific instruction for the revision (e.g., "make this shorter"), **When** the section is revised, **Then** the result reflects that instruction rather than being a generic re-draft of the section.
3. **Given** a section revision request fails or times out, **When** the researcher looks at the draft, **Then** that section (and the rest of the draft) is unchanged from before the request.

---

### Edge Cases

- What happens when a document's notes change after a draft was generated? The existing draft is not silently rewritten — it stays as generated until the researcher explicitly regenerates or revises it (consistent with Story 1's Acceptance Scenario 3: drafts persist as their own saved state).
- What happens when the underlying AI call for generation, evaluation, or a section revision fails or times out? No partial or corrupted draft is left behind — generation/regeneration either fully succeeds or leaves the previous state (no draft, or the prior draft) exactly as it was; a section revision failure leaves that section and every other section untouched.
- What happens when the researcher requests an evaluation immediately after a section revision? It evaluates the current (revised) draft — there's no reason to distinguish this from any other evaluation request.
- What happens when a requested section name/id doesn't exist in the current draft? The system refuses the revision with a clear message rather than guessing which section was meant.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST generate a structured draft article (a title and one or more ordered sections, each with a heading and body content) from a document's existing notes.
- **FR-002**: System MUST refuse to generate an article for a document with no notes yet, with a message telling the researcher to write notes first.
- **FR-003**: System MUST ground the generated draft's content in the document's actual notes rather than introducing unrelated material.
- **FR-004**: System MUST save a generated draft so it persists and is retrievable after the request that created it.
- **FR-005**: System MUST replace a document's existing draft (rather than accumulating multiple drafts) when the researcher requests generation again for that document.
- **FR-006**: System MUST provide an evaluation of a saved draft against its source notes, on the researcher's explicit request.
- **FR-007**: System MUST report, as part of an evaluation, which of the notes' major topics are not represented in the draft (coverage gaps).
- **FR-008**: System MUST report, as part of an evaluation, any draft content that is not supported by the source notes (unsupported claims).
- **FR-009**: System MUST clearly state when an evaluation finds no gaps or unsupported claims, rather than returning an empty or unclear result.
- **FR-010**: System MUST refuse an evaluation request for a document with no saved draft, with a message telling the researcher to generate one first.
- **FR-011**: System MUST indicate when a displayed evaluation report was produced against an earlier version of the draft that has since been regenerated or revised.
- **FR-012**: System MUST allow the researcher to request a revision of a single named section of the draft, optionally with a free-text instruction.
- **FR-013**: System MUST change only the targeted section's content when fulfilling a section revision request, leaving every other section exactly as it was.
- **FR-014**: System MUST refuse a section revision request that names a section not present in the current draft, with a clear message.
- **FR-015**: System MUST leave the draft (and, for a failed section revision, that section specifically) completely unchanged when a generation, evaluation, or revision request fails or times out.

### Key Entities

- **Article**: The generated draft for a document. Attributes: title, an ordered list of sections (each with a heading and body content), and when it was generated. A document has at most one current article at a time (FR-005).
- **Evaluation Report**: The result of checking an Article against its source notes. Attributes: a list of coverage gaps (note topics missing from the draft), a list of unsupported claims (draft content not traceable to the notes), an overall plain-language assessment, and which version of the draft it was produced against (FR-011).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A researcher with existing notes can go from requesting a draft to seeing a structured article in under 1 minute of processing time.
- **SC-002**: 100% of article-generation requests against a document with zero notes are refused with a clear message, never producing a fabricated draft.
- **SC-003**: In spot checks, at least 90% of a generated draft's content is traceable to the source notes it was built from.
- **SC-004**: 100% of section-revision requests leave every non-targeted section byte-identical to its pre-request content.
- **SC-005**: 100% of failed generation/evaluation/revision requests leave prior saved state (the existing draft, or the targeted section) completely unchanged — zero reported incidents of a failed request corrupting or partially overwriting a draft.
- **SC-006**: An evaluation report always states plainly, without follow-up needed, whether an issue-free draft has been confirmed or specific gaps/unsupported claims were found.

## Assumptions

- Builds directly on notes from [specs/003-notes-editor](../003-notes-editor/spec.md) and documents from [specs/002-document-ingestion-explainer](../002-document-ingestion-explainer/spec.md); a document with no notes cannot produce an article (FR-002).
- Single user, local-first, no accounts (platform constitution Principle V).
- A document has exactly one current draft article at a time (FR-005) — no draft history/versioning beyond knowing an evaluation may refer to a now-superseded version (FR-011). Keeping multiple named drafts per document is a possible future enhancement, not built here.
- There is no separate "finalize" or "publish" step in this feature — a draft is either freshly generated, or generated and evaluated; the researcher decides for themselves when it's good enough, consistent with the platform's human-stays-in-control principle and the explicit exclusion of publishing integrations.
- Evaluation is always an explicit, researcher-triggered action (FR-006) — it never runs automatically after generation or revision, consistent with the constitution's requirement that AI acts only on request.
- "Article export format" (how the researcher gets the final text out of the platform — copy, download, etc.) is left open here; this feature only requires the draft to exist and be viewable within the app, matching the platform baseline spec's own assumption on this point.

## Out of Scope

- Multiple saved drafts, draft history, or version comparison for a single document — only the current draft exists.
- Publishing or exporting the article to any external platform or file format.
- Automatic or scheduled evaluation — it is always explicitly requested.
- Incorporating source material beyond the document's own notes (e.g., pulling in outside research) into the generated draft.
- Multi-user accounts, authentication, or per-user data isolation.
