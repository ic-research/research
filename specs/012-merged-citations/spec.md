# Feature Specification: Merged Adjacent Citations

**Feature Branch**: `012-merged-citations`

**Created**: 2026-10-19

**Status**: Draft

**Input**: User request (2026-10-19): "Draft the spec for merging adjacent citations." This is a follow-up that spec 011 left out of scope: "Adjacent citations (`…sentence (A, 2017, p. 3)(B, 2019, p. 5)`): shown side by side. Merging them into one parenthesis is a follow-up."

## Where things stand

- A citation is a marker in the article carrying its number, paper and page (spec 007). Each marker displays on its own, as `[N]` or as `(Name, Year, p. N)`, depending on the article's style (spec 011).
- Markers end up next to each other in two ways:
  - Generate puts every matching passage's marker right after the passage, so two quoted passages ending at the same place give `…levels.[1][2]`.
  - A researcher can insert a citation by hand right after another.
- Side by side they read badly: `[1][2]`, or `(Vaswani et al., 2017, p. 3)(Ng, 2019, p. 2)`.
- Display is already separate from what's saved (spec 011, FR-002): the editor shows labels without rewriting the article, and the exports use the same labels.

## Clarifications

### Session 2026-10-19

- Q: How should adjacent numbered citations read? → A: As `[1, 2]`, with three or more consecutive numbers shortened to a range: `[1][2][3]` → `[1–3]`, and `[1][2][3][5]` → `[1–3, 5]`. This is the usual IEEE/Vancouver convention.
- Q: What order should merged author-year citations take? → A: Alphabetical, as APA does, and the same order as the References list: `(Ng, 2019, p. 2; Vaswani et al., 2017, p. 3)`, whatever order the markers were inserted in.
- Q: How should the same paper cited at several pages in one group read? → A: As one name with its pages combined: `(Vaswani et al., 2017, pp. 3, 9)`. Each page stays clickable on its own.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Adjacent author-year citations read as one parenthesis (Priority: P1)

The researcher's article is in author-year style. A sentence cites two papers back to back. Instead of `(Vaswani et al., 2017, p. 3)(Ng, 2019, p. 2)`, it reads `(Ng, 2019, p. 2; Vaswani et al., 2017, p. 3)`: one parenthesis, alphabetical, separated by semicolons.

**Why this priority**: Author-year citations are where side-by-side markers look most wrong, and they're what spec 011 just introduced.

**Independent Test**: In an author-year article, put markers for two different papers next to each other. They show as one parenthesis in alphabetical order. Cite the same paper at pages 3 and 9 next to each other: it shows `(Vaswani et al., 2017, pp. 3, 9)`.

**Acceptance Scenarios**:

1. **Given** two or more adjacent citations in author-year style, **When** the article is shown, **Then** they read as one parenthesis, each citation as `Name, Year, p. N`, separated by `; `, ordered as the References list orders their papers.
2. **Given** adjacent citations of the same paper at different pages, **When** shown, **Then** the paper's name appears once with its pages joined: `pp. 3, 9`, in page order.
3. **Given** a citation with no other citation next to it, **When** shown, **Then** it reads exactly as today.
4. **Given** a merged group, **When** the researcher saves, autosaves or exports, **Then** the saved article still holds one marker per citation, in the order they were written. Merging is display only.

---

### User Story 2 - Adjacent numbered citations read as one bracket (Priority: P1)

In numbered style, `[1][2]` reads `[1, 2]`, and `[1][2][3]` reads `[1–3]`.

**Why this priority**: Numbered is the default style, and generated articles produce adjacent markers in it today.

**Independent Test**: In a numbered article with markers `[1][2][3][5]` side by side, the text shows `[1–3, 5]`.

**Acceptance Scenarios**:

1. **Given** adjacent numbered citations, **When** shown, **Then** they read as one bracket with the numbers in ascending order, separated by `, `.
2. **Given** three or more consecutive numbers in a group, **When** shown, **Then** they're shortened to a range with an en dash (`1–3`). Two consecutive numbers stay a list (`1, 2`).
3. **Given** the same number twice in a group, **When** shown, **Then** it appears once.

---

### User Story 3 - What you click is what you see (Priority: P1)

Every citation in a merged group still opens its own source. Because the alphabetical or numerical order can differ from the order the markers were written in, clicking a part of a group opens the paper and page that part shows, not whatever marker happens to sit at that spot.

**Why this priority**: Spec 007's promise is that every citation leads to its source. A merge that made clicks open the wrong paper would break that.

**Independent Test**: Write `[Vaswani, p. 3][Ng, p. 2]` (in that order) in author-year style. The text shows `(Ng, 2019, p. 2; Vaswani et al., 2017, p. 3)`. Clicking "Ng, 2019, p. 2" opens Ng's paper at page 2, and clicking the Vaswani part opens Vaswani's at page 3.

**Acceptance Scenarios**:

1. **Given** a merged author-year group, **When** the researcher clicks any one citation's text in it, **Then** that citation's paper opens at that citation's page.
2. **Given** a merged numbered group such as `[1, 2]` or `[1–3, 5]`, **When** the researcher clicks a number shown, **Then** that number's paper opens at its page.
3. **Given** a range such as `[1–3]`, **When** shown, **Then** the numbers shown (1 and 3) are clickable. A number hidden inside the range (2) isn't, and it remains listed in References.
4. **Given** a group containing a removed source, **When** its part is clicked, **Then** the researcher sees today's "no longer available" message (spec 007, FR-007).

---

### User Story 4 - Exports and print read the same (Priority: P2)

Markdown, Word and print show merged citations exactly as the editor does.

**Why this priority**: Exported articles are where reading quality matters most. They follow automatically if they use the same formatting as the editor.

**Independent Test**: Export an article with adjacent citations in each style, as Markdown, Word and PDF. Each shows the same merged text as the editor.

**Acceptance Scenarios**:

1. **Given** adjacent citations, **When** the article is exported (Markdown or Word) or printed, **Then** each group reads as one parenthesis or bracket, identical to the editor.
2. **Given** an export, **When** its References section is read, **Then** it's unchanged by merging (spec 011, FR-010).

---

### Edge Cases

- **What counts as adjacent**: markers with nothing between them, or only spaces. Any other character (a comma, a word, a line break) or a different paragraph keeps them apart.
- **Spaces between merged markers** are kept in the saved article and don't add gaps to the merged text: `[1] [2]` and `[1][2]` both read `[1, 2]`.
- **Typing between two merged citations** splits the group at once. Deleting the text between two citations merges them.
- **Switching style** regroups the same markers in the new style, and switching back restores the previous reading (spec 011, FR-002).
- **A removed source in an author-year group** reads `source removed, p. 2` within the parenthesis and sorts last, as in References. In numbered style its number takes part like any other.
- **The same paper at the same page twice** in one group appears once (`p. 3`, not `pp. 3, 3`).
- **Pages in a combined group** are in ascending order. Three or more consecutive pages are *not* shortened to a range: `pp. 3, 4, 5`. Page ranges would read as a passage spanning those pages.
- **A group mixing papers with the same name and year** keeps their letters (`Smith et al., 2020a, p. 2; Smith et al., 2020b, p. 9`), sorted as References sorts them.
- **Copy, paste, getHTML, references sync and the uncited-claim check** see the separate markers exactly as today.
- **A new citation inserted by hand** next to an existing one merges with it as soon as it's inserted.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Citation markers separated by nothing or only whitespace, within one paragraph, MUST display as one group. A lone marker displays as today.
- **FR-002**: An author-year group MUST read as one parenthesis: citations as `Name, Year, p. N`, separated by `; `, in the order the References list sorts their papers, removed sources last. The same paper's citations MUST be combined as `Name, Year, pp. A, B`, pages ascending, without duplicates.
- **FR-003**: A numbered group MUST read as one bracket: numbers ascending, without duplicates, separated by `, `, with runs of three or more consecutive numbers written as a range with an en dash.
- **FR-004**: Merging MUST be display only. The saved article, its references, copy and paste, and every check that reads markers MUST be unchanged, and switching style MUST regroup without a save.
- **FR-005**: Clicking a citation's text within a group MUST open the paper and page that text shows. Numbers hidden inside a range need not be clickable.
- **FR-006**: The editor, Markdown and Word exports, and print MUST show identical text for every group.
- **FR-007**: Groups MUST update as the article is edited (typing between citations splits a group; inserting a citation next to another joins it) without waiting for a save to show the result.

### Key Entities

None new. A group is computed from adjacent markers whenever the article is displayed or exported, and never stored.

## Success Criteria *(mandatory)*

- **SC-001**: No two citations ever display side by side as separate brackets or parentheses, in either style, in the editor or any export.
- **SC-002**: Every citation visible in a group opens the source it names.
- **SC-003**: Merging never changes the saved article: an article saved, reloaded and exported has the same markers as before the feature.

## Out of Scope

- Merging citations that aren't adjacent, such as several citations in one sentence separated by words.
- Prefixes and suffixes within a citation (`see`, `e.g.`, `cf.`), and "ibid.".
- Page ranges (`pp. 3–5`) within a combined group (see Edge Cases).
- Making numbers hidden inside a range clickable, for example with a hover list.

## Relation to Earlier Specs

- **007**: Markers, numbering and click-to-source are unchanged. FR-005 keeps every visible citation leading to its source.
- **011**: The labels and the in-text names come from the same formatter. This spec only decides how adjacent labels combine, in the editor and the exports alike (011, FR-003 and FR-010). Adjacent citations were 011's listed follow-up.
