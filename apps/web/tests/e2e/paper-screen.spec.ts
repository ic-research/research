import { expect, test, type Page } from "@playwright/test";

import { PROJECT_A, PROJECT_B, QUANTIZATION, READING_LIST, TERNARY } from "./libraryMocks";
import { MULTIPAGE_PDF, PAPER, highlight, mockPaper, samplePaper } from "./paperMocks";
import { selectSamplePassage } from "./pdfHelpers";

// specs/014-paper-library, User Story 4 (T012): a paper's own screen.

const panel = (page: Page) => page.getByRole("complementary", { name: "About this paper" });
const field = (page: Page, label: string) =>
  panel(page).getByRole("button", { name: new RegExp(`^${label}\\b`) });

async function open(page: Page, query = "") {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/library/${PAPER}${query}`);
  await expect(panel(page)).toBeVisible();
}

test("the paper opens beside its details, without Ask", async ({ page }) => {
  await mockPaper(page);
  await open(page);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Attention Is All You Need");
  await expect(page.getByRole("link", { name: "Library" }).first()).toHaveAttribute(
    "href",
    "/library",
  );
  await expect(
    page.getByText("Attention mechanisms allow models to focus on relevant context."),
  ).toBeAttached({
    timeout: 15000,
  });
  // Chat stays in projects: no selection menu, no region capture.
  await expect(page.getByRole("button", { name: "Capture region" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  await expect(field(page, "Authors")).toContainText("Ashish Vaswani, Noam Shazeer");
  await expect(field(page, "Year")).toContainText("2017");
  await expect(field(page, "Venue")).toContainText("Add a venue");
  await expect(panel(page)).toContainText("15 pages");
  // Day and month order follow the browser's locale.
  await expect(panel(page)).toContainText(/Added (October 1, 2026|1 October 2026)/);
});

test("a detail is edited in place and saved on its own", async ({ page }) => {
  const mock = await mockPaper(page);
  await open(page);

  await field(page, "Venue").click();
  const venue = panel(page).getByRole("textbox", { name: "Venue" });
  await expect(venue).toBeFocused();
  await venue.fill("NeurIPS 2017");
  await venue.press("Enter");

  await expect(panel(page).getByText("Saved")).toBeVisible();
  await expect(field(page, "Venue")).toContainText("NeurIPS 2017");
  expect(mock.patches).toEqual([{ venue: "NeurIPS 2017" }]);

  // Leaving a field saves it too.
  await field(page, "Year").click();
  await panel(page).getByRole("textbox", { name: "Year" }).fill("2018");
  await panel(page).getByRole("tab", { name: "Details" }).click();
  await expect(field(page, "Year")).toContainText("2018");
  expect(mock.patches.at(-1)).toEqual({ year: 2018 });
});

test("Escape puts the value back, and a refusal keeps the field open", async ({ page }) => {
  const mock = await mockPaper(page);
  await open(page);

  await field(page, "Title").click();
  await panel(page).getByRole("textbox", { name: "Title" }).fill("Something else");
  await page.keyboard.press("Escape");
  await expect(field(page, "Title")).toContainText("Attention Is All You Need");

  await field(page, "DOI").click();
  const doi = panel(page).getByRole("textbox", { name: "DOI" });
  await doi.fill("not a doi");
  await doi.press("Enter");
  await expect(panel(page).getByRole("alert")).toHaveText(
    "That isn't a DOI. A DOI looks like 10.1038/nature14539.",
  );
  await expect(doi).toBeFocused();
  // Fixed, it's saved and shown as stored.
  await doi.fill("https://doi.org/10.1038/NATURE14539");
  await doi.press("Enter");
  await expect(field(page, "DOI")).toContainText("10.1038/nature14539");
  expect(mock.patches).toEqual([{ doi: "https://doi.org/10.1038/NATURE14539" }]);

  // A year has to be a number, checked before anything is sent.
  await field(page, "Year").click();
  await panel(page).getByRole("textbox", { name: "Year" }).fill("soon");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("alert")).toHaveText("Year must be a number, like 2017.");
  expect(mock.patches).toHaveLength(1);
});

test("authors are edited one per line", async ({ page }) => {
  const mock = await mockPaper(page);
  await open(page);

  await field(page, "Authors").click();
  const authors = panel(page).getByRole("textbox", { name: "Authors" });
  await expect(authors).toHaveValue("Vaswani, Ashish\nShazeer, Noam");
  await expect(panel(page)).toContainText("One per line, as Family, Given.");
  // A comma with nothing before it isn't a family name.
  await authors.fill(", Ashish");
  await authors.press("ControlOrMeta+Enter");
  await expect(panel(page).getByRole("alert")).toHaveText(
    "Line 1 needs a family name before the comma.",
  );
  expect(mock.patches).toEqual([]);

  await authors.fill("Vaswani, Ashish\nShazeer, Noam\nGoogle Brain");
  await authors.press("ControlOrMeta+Enter");

  await expect(field(page, "Authors")).toContainText("Ashish Vaswani, Noam Shazeer, Google Brain");
  expect(mock.patches).toEqual([
    {
      authors: [
        { family: "Vaswani", given: "Ashish" },
        { family: "Shazeer", given: "Noam" },
        { name: "Google Brain" },
      ],
    },
  ]);
});

test("the DOI and arXiv ID open their pages", async ({ page }) => {
  await mockPaper(page);
  await open(page);
  await expect(panel(page).getByRole("link", { name: "Open the DOI" })).toHaveAttribute(
    "href",
    "https://doi.org/10.48550/arxiv.1706.03762",
  );
  await expect(panel(page).getByRole("link", { name: "Open on arXiv" })).toHaveAttribute(
    "href",
    "https://arxiv.org/abs/1706.03762",
  );
});

test("categories are shown, removed and added from the panel", async ({ page }) => {
  const mock = await mockPaper(page, samplePaper({ category_ids: [TERNARY, READING_LIST] }));
  await open(page);
  const categories = panel(page).getByRole("region", { name: "Categories" });

  await expect(categories.getByRole("link", { name: "Quantization › Ternary" })).toHaveAttribute(
    "href",
    `/library?category=${TERNARY}`,
  );
  await categories.getByRole("button", { name: "Remove from Ternary" }).click();
  await expect(categories.getByRole("link")).toHaveText(["Reading list"]);
  expect(mock.categoryPuts).toEqual([[READING_LIST]]);
  await categories.getByRole("button", { name: "Remove from Reading list" }).click();
  await expect(categories).toContainText("In no category.");
  expect(mock.categoryPuts.at(-1)).toEqual([]);

  await categories.getByRole("button", { name: "Add to a category" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Reading list" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Quantization" }).click();
  await page.keyboard.press("Escape");
  await expect(categories.getByRole("link")).toHaveText(["Quantization", "Reading list"]);
  expect(mock.categoryPuts.at(-1)?.sort()).toEqual([QUANTIZATION, READING_LIST].sort());
});

test("projects are links, and the paper is added to another from here", async ({ page }) => {
  const mock = await mockPaper(page);
  await open(page);
  const projects = panel(page).getByRole("region", { name: "Projects" });

  await expect(projects.getByRole("link", { name: "CAT-Q" })).toHaveAttribute(
    "href",
    `/projects/${PROJECT_A}?paper=${PAPER}`,
  );
  await projects.getByRole("button", { name: "Add to a project" }).click();
  // Only the projects it isn't in.
  await expect(page.getByRole("menuitem")).toHaveText(["Reading group"]);
  await page.getByRole("menuitem", { name: "Reading group" }).click();

  await expect(page.getByText("Added to “Reading group”.")).toBeVisible();
  await expect(projects.getByRole("link")).toHaveText(["CAT-Q", "Reading group"]);
  expect(mock.projectAdds).toEqual([PROJECT_B]);

  await projects.getByRole("button", { name: "Add to a project" }).click();
  await expect(page.getByText("It's in every project.")).toBeVisible();
});

test("the panel collapses, and stays collapsed", async ({ page }) => {
  await mockPaper(page);
  await open(page);

  await panel(page).getByRole("button", { name: "Hide side panel" }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Show side panel" })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Show side panel" }).click();
  await expect(panel(page)).toBeVisible();
  await page.reload();
  await expect(panel(page)).toBeVisible();
});

test("a processing paper can be read while it's prepared", async ({ page }) => {
  const mock = await mockPaper(page, samplePaper({ ingestion_status: "processing" }));
  await open(page);
  await expect(page.getByRole("status").filter({ hasText: "Processing this paper" })).toBeVisible();

  mock.paper = { ...mock.paper, ingestion_status: "ready" };
  await expect(page.getByRole("status").filter({ hasText: "Processing this paper" })).toHaveCount(
    0,
    {
      timeout: 8000,
    },
  );
});

test("a failed paper says why and can be retried", async ({ page }) => {
  const mock = await mockPaper(
    page,
    samplePaper({
      ingestion_status: "failed",
      ingestion_error: "This PDF has no text to read. It may be a scan.",
    }),
  );
  await open(page);
  const notice = page.getByRole("status").filter({ hasText: "It may be a scan." });

  await notice.getByRole("button", { name: "Retry" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Processing this paper" })).toBeVisible();
  expect(mock.retried).toBe(1);
});

test("details being looked up say so, then appear", async ({ page }) => {
  const mock = await mockPaper(
    page,
    samplePaper({ venue: null, abstract: null, lookup_pending: true }),
  );
  await open(page);
  await expect(field(page, "Abstract")).toContainText("Looking it up…");

  mock.paper = { ...mock.paper, abstract: "Found on arXiv.", venue: "", lookup_pending: false };
  await expect(field(page, "Abstract")).toContainText("Found on arXiv.", { timeout: 8000 });
  await expect(field(page, "Venue")).toContainText("Add a venue");
});

test("?page= opens the paper at that page", async ({ page }) => {
  await mockPaper(page, samplePaper({ page_count: 5 }), MULTIPAGE_PDF);
  await open(page, "?page=4");
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("?section= says where a passage is when its page isn't known", async ({ page }) => {
  await mockPaper(page);
  await open(page, "?section=Model%20Architecture");
  const notice = page.getByRole("status").filter({ hasText: "This passage is in" });
  await expect(notice).toContainText("Model Architecture");
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
});

test("old /documents links open the library screen", async ({ page }) => {
  await mockPaper(page);
  await page.goto(`/documents/${PAPER}`);
  await expect(page).toHaveURL(new RegExp(`/library/${PAPER}$`));
  await expect(panel(page)).toBeVisible();
});

test("a paper that isn't in the library says so", async ({ page }) => {
  await page.route("**/api/documents/ffffffff-0000-4000-8000-000000000009", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: '{"detail":"Document not found"}',
    }),
  );
  await page.goto("/library/ffffffff-0000-4000-8000-000000000009");
  await expect(page.getByText("This paper isn’t in your library.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the library" })).toHaveAttribute(
    "href",
    "/library",
  );
});

// --- Notes and Highlights (T013) -------------------------------------------------

const tab = (page: Page, name: string) =>
  panel(page).getByRole("tab", { name: new RegExp(`^${name}`) });

test("the paper's notes are kept with it, saved as they're written", async ({ page }) => {
  const mock = await mockPaper(page, samplePaper(), undefined, {
    note: "Check the warm-up schedule.",
  });
  await open(page);

  await tab(page, "Notes").click();
  const notes = panel(page).getByRole("textbox", { name: "Notes on this paper" });
  await expect(notes).toHaveValue("Check the warm-up schedule.");
  await expect(panel(page)).toContainText("Kept with the paper, the same in every project.");

  await notes.fill("Check the warm-up schedule.\nCompare with the ternary run.");
  await expect(panel(page).getByText("Saved")).toBeVisible();
  // One save for the burst of typing, after it stops.
  expect(mock.notePuts).toEqual(["Check the warm-up schedule.\nCompare with the ternary run."]);

  await tab(page, "Details").click();
  await tab(page, "Notes").click();
  await expect(notes).toHaveValue("Check the warm-up schedule.\nCompare with the ternary run.");
});

test("notes still waiting to save go when the tab is left", async ({ page }) => {
  const mock = await mockPaper(page);
  await open(page);
  await tab(page, "Notes").click();
  const notes = panel(page).getByRole("textbox", { name: "Notes on this paper" });
  await expect(notes).toBeEditable();

  await notes.fill("Quick thought");
  await tab(page, "Highlights").click();

  await expect.poll(() => mock.notePuts).toEqual(["Quick thought"]);
});

test("highlights are listed in reading order, older ones by page", async ({ page }) => {
  await mockPaper(page, samplePaper({ page_count: 5 }), MULTIPAGE_PDF, {
    highlights: [
      highlight("hl-4", 4, 0.3, null, "yellow"),
      highlight("hl-2b", 2, 0.6, "a later passage on page two"),
      highlight("hl-2a", 2, 0.2, "an earlier passage on page two"),
    ],
  });
  await open(page);

  await expect(tab(page, "Highlights")).toContainText("3");
  await tab(page, "Highlights").click();
  const items = panel(page).getByRole("list", { name: "Highlights" }).getByRole("button");
  await expect(items).toHaveText([
    /^an earlier passage on page twoPage 2$/,
    /^a later passage on page twoPage 2$/,
    "Highlight on page 4",
  ]);
  await expect(panel(page)).toContainText("3 highlights, in reading order");
});

test("choosing a highlight shows it on its page", async ({ page }) => {
  await mockPaper(page, samplePaper({ page_count: 5 }), MULTIPAGE_PDF, {
    highlights: [highlight("hl-2", 2, 0.2, "on page two"), highlight("hl-4", 4, 0.3, null)],
  });
  await open(page);
  await expect(page.getByLabel("Current page")).toHaveValue("1", { timeout: 15000 });

  await tab(page, "Highlights").click();
  await panel(page).getByRole("button", { name: "Highlight on page 4" }).click();

  const mark = page.locator('[data-highlight-id="hl-4"]').first();
  await expect(mark).toHaveClass(/pdf-highlight-pulse/);
  await expect(mark).toBeInViewport();
  await expect(page.getByLabel("Current page")).toHaveValue("4");
  // It fades, and choosing it again pulses it again.
  await expect(mark).not.toHaveClass(/pdf-highlight-pulse/, { timeout: 4000 });
  await panel(page).getByRole("button", { name: "Highlight on page 4" }).click();
  await expect(mark).toHaveClass(/pdf-highlight-pulse/);
});

test("a new highlight keeps its text and joins the list", async ({ page }) => {
  const mock = await mockPaper(page);
  await open(page);
  await tab(page, "Highlights").click();
  await expect(panel(page)).toContainText("No highlights yet.");

  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await selectSamplePassage(page, { snippet: "Attention mechanisms" });

  const items = panel(page).getByRole("list", { name: "Highlights" }).getByRole("button");
  await expect(items).toHaveText([
    /^Attention mechanisms allow models to focus on relevant context\.Page 1$/,
  ]);
  await expect
    .poll(() => mock.highlightPuts.at(-1)?.[0]?.text)
    .toBe("Attention mechanisms allow models to focus on relevant context.");
});

test("a paper with no highlights says how to make one", async ({ page }) => {
  await mockPaper(page);
  await open(page);
  await tab(page, "Highlights").click();
  await expect(panel(page)).toContainText("No highlights yet.");
  await expect(panel(page)).toContainText(
    "They’re the same here and in every project this paper is in.",
  );
});

test("below 1280px the panel starts closed, over the paper, and isn't remembered", async ({
  page,
}) => {
  await mockPaper(page, samplePaper({ page_count: 5 }), MULTIPAGE_PDF, {
    highlights: [highlight("hl-4", 4, 0.3, "on page four")],
  });
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(`/library/${PAPER}`);
  // The paper first: the panel would cover half of it.
  await expect(page.getByRole("button", { name: "Show side panel" })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Show side panel" }).click();
  await tab(page, "Highlights").click();
  await panel(page)
    .getByRole("button", { name: /^on page four/ })
    .click();
  // It steps aside for the highlight.
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('[data-highlight-id="hl-4"]').first()).toBeInViewport();

  // Closed with its own button there too.
  await page.getByRole("button", { name: "Show side panel" }).click();
  await panel(page).getByRole("button", { name: "Hide side panel" }).click();
  await expect(panel(page)).toHaveCount(0);

  // None of that changes what a wide window remembers: open.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(panel(page)).toBeVisible();
});

// --- Add to notes from a selection (T018) ------------------------------------------

test("a selected passage goes into the paper's notes", async ({ page }) => {
  const mock = await mockPaper(page, samplePaper(), undefined, { note: "Earlier thought." });
  await open(page);

  await selectSamplePassage(page, { snippet: "Attention mechanisms" });
  const menu = page.getByRole("menu", { name: "Selection" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Add to notes"]);
  await menu.getByRole("menuitem", { name: "Add to notes" }).click();

  await expect(tab(page, "Notes")).toHaveAttribute("aria-selected", "true");
  const notes = panel(page).getByRole("textbox", { name: "Notes on this paper" });
  const expected =
    "Earlier thought.\n\nAttention mechanisms allow models to focus on relevant context.\n";
  await expect(notes).toHaveValue(expected);
  await expect.poll(() => mock.notePuts.at(-1)).toBe(expected);

  // A second passage follows the first; switching tabs doesn't add either again.
  await tab(page, "Details").click();
  await selectSamplePassage(page, { snippet: "Attention mechanisms" });
  await page
    .getByRole("menu", { name: "Selection" })
    .getByRole("menuitem", { name: "Add to notes" })
    .click();
  await expect(notes).toHaveValue(
    `${expected}\nAttention mechanisms allow models to focus on relevant context.\n`,
  );
  await tab(page, "Highlights").click();
  await tab(page, "Notes").click();
  await expect(notes).toHaveValue(
    `${expected}\nAttention mechanisms allow models to focus on relevant context.\n`,
  );
});

test("below 1280px, adding to notes opens the panel at Notes", async ({ page }) => {
  await mockPaper(page);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(`/library/${PAPER}`);
  await expect(panel(page)).toHaveCount(0);

  await selectSamplePassage(page, { snippet: "Attention mechanisms" });
  await page
    .getByRole("menu", { name: "Selection" })
    .getByRole("menuitem", { name: "Add to notes" })
    .click();

  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole("textbox", { name: "Notes on this paper" })).toHaveValue(
    "Attention mechanisms allow models to focus on relevant context.\n",
  );
});
