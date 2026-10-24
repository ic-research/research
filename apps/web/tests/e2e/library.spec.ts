import { expect, test, type Page } from "@playwright/test";

import {
  ATTENTION,
  FAILED,
  PROJECT_A,
  PROJECT_B,
  SCHRODINGER,
  mockLibrary,
  samplePapers,
} from "./libraryMocks";

// specs/014-paper-library, User Story 1 (T010): the library page.

const rows = (page: Page) => page.getByTestId("library-paper");
const titles = (page: Page) => rows(page).locator("a > span:first-child");

test("the sidebar's Library opens the library", async ({ page }) => {
  await mockLibrary(page);
  await page.goto("/");
  const link = page.getByRole("link", { name: "Library", exact: true });
  await link.click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await expect(link).toHaveAttribute("aria-current", "page");
});

test("every paper is listed, newest first, with its details and state", async ({ page }) => {
  await mockLibrary(page);
  await page.goto("/library");

  await expect(page.getByText("4 papers")).toBeVisible();
  await expect(titles(page)).toHaveText([
    "CAT-Q: Cost-efficient and Accurate Ternary Quantization for LLMs",
    "scan-0042",
    "Quantisierung als Eigenwertproblem",
    "Attention Is All You Need",
  ]);
  const attention = rows(page).filter({ hasText: "Attention Is All You Need" });
  await expect(attention).toContainText("Vaswani, Shazeer, Parmar et al. · 2017 · NeurIPS");
  await expect(attention.getByRole("link")).toHaveAttribute("href", `/library/${ATTENTION}`);
  await expect(rows(page).filter({ hasText: "CAT-Q" })).toContainText("Processing");
  const failed = rows(page).filter({ hasText: "scan-0042" });
  await expect(failed).toContainText("This PDF has no text to read. It may be a scan.");
});

test("a failed paper is retried from its row", async ({ page }) => {
  const library = await mockLibrary(page);
  await page.goto("/library");
  const failed = rows(page).filter({ hasText: "scan-0042" });

  await failed.getByRole("button", { name: "Retry" }).click();

  await expect.poll(() => library.retried).toEqual([FAILED]);
  await expect(failed).toContainText("Processing");
  await expect(failed.getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("search finds title, author and venue words, ignoring case and accents", async ({ page }) => {
  await mockLibrary(page);
  await page.goto("/library");
  const search = page.getByRole("searchbox", { name: "Search the library" });

  await search.fill("schrodinger");
  await expect(titles(page)).toHaveText(["Quantisierung als Eigenwertproblem"]);
  await expect(page.getByText("1 of 4 papers")).toBeVisible();

  await search.fill("neurips vaswani");
  await expect(titles(page)).toHaveText(["Attention Is All You Need"]);

  await search.fill("ternary");
  await expect(titles(page)).toHaveText([/^CAT-Q/]);

  await search.fill("diffusion");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("No papers match “diffusion”.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(search).toBeFocused();

  await search.fill("attention");
  await search.press("Escape");
  await expect(rows(page)).toHaveCount(4);
});

test("sorting by title, year or last opened is remembered", async ({ page }) => {
  await mockLibrary(page);
  await page.goto("/library");
  const sort = page.getByLabel("Sort by");

  await sort.selectOption("title");
  await expect(titles(page).first()).toHaveText("Attention Is All You Need");

  await sort.selectOption("year");
  await expect(titles(page).nth(0)).toHaveText("Attention Is All You Need");
  await expect(titles(page).nth(1)).toHaveText("Quantisierung als Eigenwertproblem");

  await sort.selectOption("opened");
  await expect(titles(page).nth(0)).toHaveText("Quantisierung als Eigenwertproblem");
  // The date shown follows the sort: when it was last opened.
  await expect(rows(page).nth(0).getByTitle("Last opened")).toHaveText(/21/);
  await expect(rows(page).nth(1).getByTitle("Last opened")).toHaveText(/15/);

  await page.reload();
  await expect(page.getByLabel("Sort by")).toHaveValue("opened");
  await expect(titles(page).nth(0)).toHaveText("Quantisierung als Eigenwertproblem");
});

test("an empty library says what it is and how to add a paper", async ({ page }) => {
  await mockLibrary(page, []);
  await page.goto("/library");

  await expect(
    page.getByRole("heading", { name: "Every paper you read, in one place" }),
  ).toBeVisible();
  for (const way of [
    "A PDF from your computer",
    "An arXiv link or ID",
    "A DOI",
    "A link to a PDF",
  ]) {
    await expect(page.getByText(way)).toBeVisible();
  }
  // One way to add, not two.
  await expect(page.getByRole("button", { name: "Add paper" })).toHaveCount(0);
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add your first paper" }).click();
  await expect(page.getByRole("dialog", { name: "Add a paper" })).toContainText("Library");
});

test("a paper added here goes into the library, not a project", async ({ page }) => {
  const library = await mockLibrary(page, samplePapers().slice(3));
  const projectPosts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/projects"))
      projectPosts.push(request.url());
  });
  await page.route("**/api/library/papers", async (route) => {
    library.papers = [
      {
        ...samplePapers()[0],
        id: "cccccccc-0000-4000-8000-000000000001",
        title: "Highly accurate protein structure prediction",
        created_at: "2026-10-23T09:00:00Z",
      },
      ...library.papers,
    ];
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        id: "cccccccc-0000-4000-8000-000000000001",
        project_ids: [],
        title: "Highly accurate protein structure prediction",
        ingestion_status: "processing",
        last_opened_at: null,
      }),
    });
  });
  await page.goto("/library");

  await page.getByRole("button", { name: "Add paper" }).click();
  await page.getByLabel("arXiv link, DOI or PDF link").fill("10.1038/s41586-021-03819-2");
  await page.getByRole("button", { name: "Add", exact: true }).click();

  await expect(page.getByRole("dialog", { name: "Add a paper" })).toHaveCount(0);
  await expect(
    page.getByText("Added “Highly accurate protein structure prediction” to your library."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/library$/);
  await expect(titles(page).first()).toHaveText("Highly accurate protein structure prediction");
  expect(projectPosts).toEqual([]);
});

test("a paper already in the library offers to open it", async ({ page }) => {
  await mockLibrary(page);
  await page.route("**/api/library/papers", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        error: "already_in_library",
        message: "“Attention Is All You Need” is already in your library.",
        document_id: ATTENTION,
        title: "Attention Is All You Need",
      }),
    }),
  );
  await page.route(`**/api/documents/${ATTENTION}`, (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: "{}" }),
  );
  await page.goto("/library");

  await page.getByRole("button", { name: "Add paper" }).click();
  await page.getByLabel("arXiv link, DOI or PDF link").fill("1706.03762");
  await page.getByRole("button", { name: "Add", exact: true }).click();

  const notice = page.getByRole("status").filter({ hasText: "already in your library" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Open paper" }).click();
  await expect(page).toHaveURL(new RegExp(`/library/${ATTENTION}`));
});

test("deleting a paper names the projects that use it", async ({ page }) => {
  const library = await mockLibrary(page);
  await page.goto("/library");
  const attention = rows(page).filter({ hasText: "Attention Is All You Need" });

  await attention.hover();
  await attention.getByRole("button", { name: "Actions for Attention Is All You Need" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();

  const dialog = page.getByRole("dialog", { name: "Delete paper" });
  await expect(dialog).toContainText(
    "It's also removed from CAT-Q and Reading group, the 2 projects that use it.",
  );
  await expect(dialog.getByRole("button", { name: "Keep" })).toBeFocused();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();

  await expect(dialog).toHaveCount(0);
  await expect.poll(() => library.deleted).toEqual([ATTENTION]);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByText("Deleted “Attention Is All You Need”.")).toBeVisible();
});

test("a paper in no project says so before it's deleted", async ({ page }) => {
  const library = await mockLibrary(page);
  await page.goto("/library");
  const processing = rows(page).filter({ hasText: "CAT-Q" });

  await processing.getByRole("button", { name: /^Actions for CAT-Q/ }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete paper" });
  await expect(dialog).toContainText("It isn't in any project.");
  await dialog.getByRole("button", { name: "Keep" }).click();
  await expect(dialog).toHaveCount(0);
  expect(library.deleted).toEqual([]);
});

test("a long library renders in steps, and search covers all of it", async ({ page }) => {
  // SC-005: 2,000 papers open and filter as fast as 20.
  const base = samplePapers()[3];
  const papers = Array.from({ length: 2000 }, (_, i) => ({
    ...base,
    id: `cccc${String(i).padStart(4, "0")}-0000-4000-8000-000000000000`,
    title: `Paper number ${i}`,
    created_at: new Date(Date.UTC(2026, 9, 22) - i * 60_000).toISOString(),
  }));
  await mockLibrary(page, papers);
  await page.goto("/library");

  await expect(page.getByText("2000 papers")).toBeVisible();
  await expect(rows(page)).toHaveCount(100);
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect(rows(page)).toHaveCount(200);

  // Far past what's rendered.
  await page.getByRole("searchbox", { name: "Search the library" }).fill("number 1999");
  await expect(titles(page)).toHaveText(["Paper number 1999"]);
  await expect(page.getByText("1 of 2000 papers")).toBeVisible();
  // A new search starts from the top, 100 at a time.
  await page.getByRole("searchbox", { name: "Search the library" }).fill("paper");
  await expect(rows(page)).toHaveCount(100);
});

test("a row's menu adds the paper to a project it isn't in", async ({ page }) => {
  // T017: Schrödinger's paper is in Reading group only.
  // No paper processing: the list mustn't refresh itself while polling.
  const library = await mockLibrary(
    page,
    samplePapers().filter((paper) => paper.ingestion_status !== "processing"),
  );
  await page.goto("/library");
  const row = rows(page).filter({ hasText: "Quantisierung" });

  await row.hover();
  await row.getByRole("button", { name: /^Actions for Quantisierung/ }).click();
  await page.getByRole("menuitem", { name: "Add to project…" }).click();
  const list = page.getByRole("menu", { name: "Add to project" });
  await expect(list.getByRole("menuitem", { name: "Reading group" })).toBeDisabled();
  await expect(list.getByRole("menuitem", { name: "CAT-Q" })).toBeFocused();
  await list.getByRole("menuitem", { name: "CAT-Q" }).click();

  await expect(page.getByText("Added to “CAT-Q”.")).toBeVisible();
  expect(library.projectAdds).toEqual([[PROJECT_A, [SCHRODINGER]]]);
  // Now in both: both are ticked.
  await row.hover();
  await row.getByRole("button", { name: /^Actions for Quantisierung/ }).click();
  await page.getByRole("menuitem", { name: "Add to project…" }).click();
  await expect(
    page.getByRole("menu", { name: "Add to project" }).getByRole("menuitem", { disabled: true }),
  ).toHaveCount(2);
  expect(PROJECT_B).toBeTruthy();
});
