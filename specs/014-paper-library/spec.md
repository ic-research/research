# Feature Specification: Paper Library

**Feature Branch**: `014-paper-library`

**Created**: 2026-10-23

**Status**: Draft

**Input**: User request (2026-10-23):

> "The next feature that we have to work on is a paper library. The library will show the papers uploaded by the user. The user can upload a PDF of the paper or provide a link to arXiv or a PDF which we can download. The paper will be stored in storage and the list will be stored in a database table. The UI will have an option to categorize a paper and subcategorize as well. That will help our users manage papers in different buckets and buckets inside those buckets. Mendeley's UI was good, but pretty old. In the age of agentic AI, we need a pretty, beautiful, simple, clean UI that helps the readers rather than bombarding them with more options. Check other platforms that have paper libraries like SciSpace, alphaXiv, Scite, etc. Use the existing design guidelines in the light theme and dark theme. There will be a detail screen that will render the paper and its details on the side. This is not related to a project. It is outside of a project. Keep it outside."

The same message also said: "Bedrock is not working right now. Keep the integration, but we will use OpenAI models for now." Spec 013 is unchanged, and its live check (T015) waits on the AWS account.

## Where things stand

- **Every paper belongs to exactly one project** (`document.project_id`, required).
  - A paper is added from inside a project: an upload, an arXiv link, a DOI, or a PDF link (spec 009). On upload it's stored, indexed for Chat and meaning search, and its details are looked up (spec 011).
  - The same paper in two projects means two uploads, two copies and two indexes. The duplicate check (spec 009) only looks inside one project.
  - **Deleting a project deletes its papers**, with their files, vectors and highlights.
- **Paper details** are edited in a dialog (spec 011): title, authors and year, with the arXiv ID or DOI when imported.
- **Highlights** belong to a paper, not to a project (`pdf_highlight`). **Notes** belong to a project; there are no notes on a paper.
- **The sidebar** offers Home, New project, the list of projects, and Settings. The old `/library` route only redirects home, and `/documents/{id}` sends you to the paper's project.
- **Cross-project search** (spec 010) already finds papers and passages across every project.

## What others do (researched 2026-10-23)

- **SciSpace:** the library holds every paper you've uploaded, organised into folders by theme or project, with questions asked across library papers ([HKMU guide](https://www.hkmu.edu.hk/oetools/?p=23856), [ExpertBeacon review](https://expertbeacon.com/scispace-ai-reviews-your-ultimate-guide-to-smarter-research/)).
- **alphaXiv:** a library to bookmark and organise papers. The reader shows highlights, personal notes and an assistant beside the paper ([App Store listing](https://apps.apple.com/us/app/alphaxiv/id6782411985)).
- **Scite:** Collections live in the sidebar, and each can scope the assistant to its own papers ([Scite blog](https://scite.ai/blog/introducing-collections)).
- **Zotero:** collections nest, and one item can sit in several collections without duplicating its PDF. Deep trees get unwieldy when a topic belongs under two parents ([Zotero forums](https://forums.zotero.org/discussion/comment/24016)), and nested tags have been asked for and declined ([forum](https://forums.zotero.org/discussion/comment/185086)).

**What we take from this:**
- One library of everything you've added.
- Shallow categories a paper can share, rather than a deep folder tree.
- A reader that puts the paper first with one quiet side panel.
- None of the toolbars, columns and option panels Mendeley's generation of reference managers showed by default.

## Clarifications

### Session 2026-10-23

- Q: How does the library relate to projects? → A: **One library, which projects use.** Every paper lives in the library, including papers added inside a project. A library paper can be added to any project without being uploaded or indexed again. A paper no longer belongs to exactly one project.
- Q: How do categories work? → A: **Two levels, several per paper.** Categories can hold subcategories, one level deep, and a paper can be in any number of categories or subcategories without its file being duplicated.
- Q: What does the paper's detail screen offer beside the paper? → A: **Details, notes and highlights.**
  - **Details:** editable title, authors, year, venue, abstract, DOI and arXiv ID, plus its categories and the projects it's in.
  - **Notes:** the researcher's own notes on the paper.
  - **Highlights:** the highlights made in the paper, each one leading to its place.
  - There's no question-asking here: Chat stays in projects.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every paper in one library (Priority: P1)

A **Library** entry in the sidebar opens a page listing every paper the researcher has added, whether in a project or straight into the library. Each paper shows its title, authors and year, its categories, and whether it's ready to read. Papers can be added here directly, by uploading a PDF or giving an arXiv link, a DOI, or a link to a PDF, without choosing a project.

**Why this priority**: The library is the feature. Everything else organises or opens what this page lists.

**Independent Test**: Open Library. It lists the papers from every project. Add an arXiv paper there: it appears, processing at first, then ready, and it belongs to no project. Add the same arXiv paper again: you're told it's already in the library, with a link to it.

**Acceptance Scenarios**:

1. **Given** papers added in two projects, **When** the researcher opens Library, **Then** every one of them is listed once, newest first, with its title, authors and year (where known), categories and state.
2. **Given** the Library page, **When** the researcher adds a paper by file, arXiv link, DOI or PDF link, **Then** it's stored, indexed and has its details looked up as in a project today, and it appears in the library in no project.
3. **Given** a paper already in the library (same arXiv ID, DOI, or identical file), **When** it's added again, from the library or from any project, **Then** no copy is made. The researcher is told it's already there and can open it. Added inside a project, the existing paper is added to that project instead.
4. **Given** a paper that failed to process, **When** it's listed, **Then** it says so with the reason, and it can be retried or removed.
5. **Given** many papers, **When** the researcher types in the library's search field, **Then** the list narrows to papers whose title, authors or venue match, as they type. They can also sort by date added, title, year or last opened.
6. **Given** an empty library, **When** it's opened, **Then** it explains what the library is and offers the ways to add a paper, nothing else.

---

### User Story 2 - Projects use library papers (Priority: P1)

Projects draw their papers from the library. A paper added inside a project is added to the library and to that project. From a project, the researcher can also add papers already in the library. A paper in several projects is one paper: one file, one index, one set of highlights and notes.

**Why this priority**: This is what makes it one library, per the clarification, rather than a second place papers live. Without it, the same paper is still uploaded twice.

**Independent Test**: In project A, upload a paper. It's in the library. In project B, choose Add paper, then From your library, and pick it: it's in B too, ready at once, with nothing uploaded or indexed again. Ask about it in B's Chat: it's found. Remove it from A: it's still in B and in the library.

**Acceptance Scenarios**:

1. **Given** a project, **When** the researcher adds a paper by file or link there, **Then** it's in the library and in that project.
2. **Given** a project, **When** the researcher picks papers from the library to add, **Then** they're in the project at once, ready if they were ready, without being uploaded, stored or indexed again.
3. **Given** a paper in a project, **When** it's removed from the project, **Then** it leaves only that project: it stays in the library and in any other project, with its highlights and notes.
4. **Given** a paper, **When** it's deleted from the library, **Then** the researcher is first told which projects use it. On confirming, it's removed everywhere, with its file, index, highlights and notes. Articles that cited it show it as a removed source, as they do today (spec 007).
5. **Given** a project, **When** it's deleted, **Then** its papers stay in the library. Only the project's notes, chat, article, and its membership of those papers are removed. This changes what happens today.
6. **Given** papers in projects before this feature, **When** it ships, **Then** each is in the library and still in its project, with everything that referred to it (citations, highlights, chat sources) unchanged.

---

### User Story 3 - Categories and subcategories (Priority: P1)

The library's side column lists **All papers**, **Unfiled**, then the researcher's categories, each with its subcategories beneath it and a paper count. The researcher creates, renames and deletes categories and subcategories there. A paper can be put into any number of them, and choosing one lists its papers.

**Why this priority**: Organising papers into "buckets and buckets inside those buckets" is the other half of the request.

**Independent Test**:
1. Create the category "Quantization" with the subcategory "Ternary".
2. Put a paper in "Ternary" and also in the category "Reading list".
3. Choose "Quantization": the paper is listed (a category includes its subcategories' papers). Choose "Ternary" or "Reading list": it's listed. Choose "Unfiled": it isn't.
4. Delete "Ternary": the paper is still in "Reading list" and still in the library.

**Acceptance Scenarios**:

1. **Given** the library, **When** the researcher creates a category, or a subcategory inside one, **Then** it appears in the side column at once. A subcategory can't hold further subcategories.
2. **Given** a paper, **When** the researcher assigns it to categories or subcategories (from its row or its detail screen), **Then** it appears under each, and nothing is copied.
3. **Given** a category, **When** it's chosen, **Then** it lists its own papers and those of its subcategories, each once. A subcategory lists its own papers.
4. **Given** papers in no category, **When** Unfiled is chosen, **Then** they're listed.
5. **Given** a category or subcategory, **When** it's renamed, **Then** every paper shows the new name. **When** it's deleted, **Then** its papers stay in the library and in their other categories. A category with subcategories asks first, since its subcategories go too.
6. **Given** names, **When** two categories at the same level, or two subcategories of one category, would share a name (ignoring case), **Then** it's refused with a message.
7. **Given** papers in the list, **When** the researcher drags one or more onto a category in the side column, **Then** they're added to it.

---

### User Story 4 - A paper's detail screen (Priority: P1)

Opening a paper from the library shows the paper itself, readable as in a project, with one side panel beside it. The panel's **Details** show the title, authors, year, venue, abstract, DOI and arXiv ID, all editable, plus the paper's categories and the projects it's in. The screen is outside any project.

**Why this priority**: Reading a paper is the point of keeping it. The request names this screen.

**Independent Test**: Open an arXiv paper from the library. The PDF shows on the left and Details on the right, with the abstract and authors filled in from arXiv. Edit the venue: it's kept. Add the paper to a category from the panel: the library shows it there. Add it to a project from the panel: the project lists it.

**Acceptance Scenarios**:

1. **Given** a paper in the library, **When** the researcher opens it, **Then** the paper renders with the existing viewer (pages, zoom, find, highlights), with the detail panel beside it. It has its own address, outside any project.
2. **Given** the Details tab, **When** it's shown, **Then** it lists title, authors, year, venue, abstract, DOI and arXiv ID (each one only when known, or as an empty field to fill), the pages and the date added, the categories and the projects. Each field is editable in place and saved automatically.
3. **Given** a DOI or arXiv ID, **When** shown, **Then** it links to its page (doi.org, arxiv.org).
4. **Given** the categories in the panel, **When** the researcher adds or removes one, **Then** the library reflects it at once.
5. **Given** the projects in the panel, **When** the researcher adds the paper to a project, or opens one, **Then** it's added (as in User Story 2) or that project opens on this paper.
6. **Given** a paper still processing, **When** it's opened, **Then** it renders as soon as the file is stored and says it's being prepared. A failed paper shows the reason.
7. **Given** the panel, **When** the researcher wants more room for the paper, **Then** it can be collapsed and reopened. It remembers which way it was left.

---

### User Story 5 - Notes and highlights on the paper (Priority: P2)

The detail panel's **Notes** tab holds the researcher's own notes on this paper, kept with the paper and the same in every project. The **Highlights** tab lists the passages highlighted in it, in page order, and choosing one shows it on its page.

**Why this priority**: Notes and highlights make the library a place to read, not just to store. Details and categories still work without them.

**Independent Test**: Highlight two passages in the paper. Highlights lists both in page order, and choosing the second scrolls to it. Write a note: it's still there after a reload, and from the paper's project.

**Acceptance Scenarios**:

1. **Given** the Notes tab, **When** the researcher writes, **Then** it's saved automatically, as project notes are. The notes belong to the paper, not to any project.
2. **Given** highlights in the paper, **When** the Highlights tab is shown, **Then** they're listed with their text and page, in page order. Choosing one scrolls to it and marks it.
3. **Given** no highlights, **When** the tab is shown, **Then** it says how to make one.
4. **Given** the paper opened in a project, **When** it's highlighted there, **Then** the same highlights show in the library, and the other way round.

---

### Edge Cases

- **Papers duplicated before this feature:** papers already in two projects as two copies stay two library entries. Merging them is out of scope. New additions never duplicate (scenario 1.3).
- **Identical files:** a file identical to one already in the library is recognised by its content, whatever its name.
- **A paper in a project's article:** removing it from that project leaves the article's citations pointing to a paper the project no longer has. They read as removed sources for that project, as today, and the paper stays in the library.
- **Project Chat** searches only that project's papers, as today.
- **Cross-project search** (spec 010) searches every library paper, and lists papers and passages once, in a **Library** group, each opening the paper's own screen. Projects' groups keep projects, notes and drafts. A paper in two projects isn't listed twice. (Decided in the plan.)
- **Categories** hold papers, not projects. A project isn't a category.
- **The library's search** filters the list by title, authors and venue. The app's global search (spec 010) is unchanged and also finds library papers.
- **Many papers:** the list stays responsive with a few thousand papers, showing them as they scroll rather than all at once.
- **An empty category or subcategory** shows that it's empty, and how to add papers to it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: There MUST be one library of every paper the researcher has added, with each paper stored once (file and database record). The list MUST be reachable from the sidebar, outside any project.
- **FR-002**: Papers MUST be addable to the library directly by PDF upload, arXiv link, DOI or PDF link. They're stored, indexed and have their details looked up as papers added in projects are today.
- **FR-003**: Adding a paper already in the library (same arXiv ID, DOI, or identical file content), from the library or from a project, MUST NOT create a copy. From a project, the existing paper MUST be added to that project.
- **FR-004**: A paper MUST be able to be in any number of projects. Adding a library paper to a project MUST NOT upload, store or index it again. Removing it from a project MUST NOT delete it.
- **FR-005**: Deleting a paper from the library MUST first state the projects using it, and then remove it everywhere, with its file, index, highlights and notes. Deleting a project MUST keep its papers in the library.
- **FR-006**: Papers existing before this feature MUST become library papers in their projects, with every reference to them (citations, highlights, chat sources, search) unchanged.
- **FR-007**: Researchers MUST be able to create, rename and delete categories, and subcategories within a category, at most two levels deep. Names MUST be unique, ignoring case, among their siblings.
- **FR-008**: A paper MUST be able to be in any number of categories and subcategories. A category's list MUST include its subcategories' papers, each once. Unfiled MUST list papers in none.
- **FR-009**: Deleting a category or subcategory MUST NOT delete papers or their other memberships. Deleting a category that holds subcategories MUST be confirmed.
- **FR-010**: The library list MUST be searchable as you type (title, authors, venue) and sortable (date added, title, year, last opened). It MUST show each paper's state (processing, ready, failed with its reason) and offer retry for a failed paper.
- **FR-011**: Each paper MUST have a detail screen outside any project: the paper rendered with the existing viewer, and a collapsible side panel with Details, Notes and Highlights.
- **FR-012**: Details MUST show and allow editing of title, authors, year, venue, abstract, DOI and arXiv ID, saved automatically. They MUST show pages, the date added, the categories and the projects, with the paper addable to a category or a project from there.
- **FR-013**: Each paper MUST have one set of the researcher's notes, autosaved and shared wherever the paper is opened.
- **FR-014**: Highlights MUST be listed per paper in page order, each leading to its place, and MUST be the same wherever the paper is opened.
- **FR-015**: The library and the detail screen MUST use the existing design system in both themes (tokens, typography, components), with no option shown that the current task doesn't need.

### Key Entities

- **Paper** (today's Document): one stored file and its record. It gains venue, abstract and a content fingerprint, and no longer has a single owning project.
- **Project membership**: a paper in a project, with when it was added. A paper has zero or more.
- **Category**: a named group with an optional parent category. A category without a parent is top-level. One with a parent is a subcategory, and can't itself be a parent.
- **Category membership**: a paper in a category or subcategory.
- **Paper note**: the researcher's notes on one paper.

## Success Criteria *(mandatory)*

- **SC-001**: A paper added once is never stored, indexed or uploaded again, however many projects it's added to.
- **SC-002**: From the library, a researcher can add a paper, file it under a subcategory and open it to read in under a minute.
- **SC-003**: Every paper that existed before the feature is in the library and still in its project, with no broken citation, highlight or chat source.
- **SC-004**: The library page shows only, by default:
  - a search field and a sort control;
  - an add-paper action;
  - the category column;
  - the list.
  Everything else is on hover, or on the paper's own screen.
- **SC-005**: The library with 2,000 papers opens and filters as fast as with 20.

## Out of Scope

- Merging papers duplicated before this feature.
- Tags, smart collections and saved searches; categories deeper than two levels.
- Sharing the library or categories with other people; teams.
- Asking questions about a paper or a category from the library (Chat stays in projects).
- Citation export (BibTeX, RIS) and reference-manager import (Zotero, Mendeley).
- Reading progress, ratings and "read / unread" states.
- Metadata extraction from uploaded PDFs beyond today's lookups (spec 011).

## Relation to Earlier Specs

- **001 / 002:** the Document "in the researcher's persistent library" returns as an actual library. Ingestion is unchanged.
- **005:** projects stop owning papers. They hold memberships, and deleting a project keeps its papers.
- **007 / 011:** citations and their details are unchanged. A paper removed from a project reads as a removed source there.
- **009:** importing is unchanged, but the duplicate check now covers the whole library and identical files.
- **010:** cross-project search finds library papers in no project too.
- **013:** papers are indexed with the active embedding index, as today.
