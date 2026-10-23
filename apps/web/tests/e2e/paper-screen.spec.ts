import { expect, test, type Page } from "@playwright/test";

import { PROJECT_A, PROJECT_B, QUANTIZATION, READING_LIST, TERNARY } from "./libraryMocks";
import { MULTIPAGE_PDF, PAPER, mockPaper, samplePaper } from "./paperMocks";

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

  await panel(page).getByRole("button", { name: "Hide details" }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Show details" })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Show details" }).click();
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
