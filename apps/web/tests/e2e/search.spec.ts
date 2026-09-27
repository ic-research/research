import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/010-cross-project-search. T008: the workspace deep links that
// search results open — ?tab=notes, ?page=N and ?section=…
const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");

async function mockMultipagePaper(page: Page) {
  await page.route(`**/api/documents/${DOCUMENT_ID}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: DOCUMENT_ID,
        project_id: PROJECT_ID,
        title: "Sample Paper",
        ingestion_status: "ready",
        page_count: 5,
        normalized_content_url: `/api/documents/${DOCUMENT_ID}/file`,
      }),
    });
  });
  await page.route(`**/api/documents/${DOCUMENT_ID}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: MULTIPAGE_PDF });
  });
}

/** Answers the navbar search with one group holding `results`. */
async function mockSearch(page: Page, results: object[]) {
  await page.route("**/api/search?**", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        query: q,
        groups: [{ project: { id: PROJECT_ID, title: "Sample project" }, results, more_papers: 0 }],
        meaning: { ran: false, error: null },
      }),
    });
  });
}

const notesTab = (page: Page) => page.getByRole("tab", { name: "Notes" });

test("?tab=notes opens the Notes tab", async ({ page }) => {
  await mockSampleDocument(page);
  await page.goto(`/projects/${PROJECT_ID}?tab=notes`);
  await expect(notesTab(page)).toHaveAttribute("aria-selected", "true");
});

test("a note result opens the Notes tab even from inside the same project", async ({ page }) => {
  await mockSampleDocument(page);
  await mockSearch(page, [
    {
      kind: "note",
      snippet: "remember routing collapse",
      highlights: [[9, 16]],
      match_count: 1,
      document_id: null,
      title: null,
      section: null,
      page: null,
      similarity: null,
    },
  ]);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await expect(page.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");

  await page.getByLabel("Search everything").fill("routing");
  await page.getByRole("region", { name: "Search results" }).getByRole("link", { name: /remember routing/ }).click();

  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}\\?tab=notes$`));
  await expect(notesTab(page)).toHaveAttribute("aria-selected", "true");
});

test("?page=4 opens the paper at page 4", async ({ page }) => {
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=4`);
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
  await expect(page.getByText(/This passage is in/)).toHaveCount(0);
});

test("a page past the end opens the last page, and a nonsense page the first", async ({ page }) => {
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=99`);
  await expect(page.getByLabel("Current page")).toHaveValue("5", { timeout: 15000 });

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=abc`);
  await expect(page.getByLabel("Current page")).toHaveValue("1", { timeout: 15000 });
});

test("a passage whose page wasn't found names its section until dismissed", async ({ page }) => {
  await mockSampleDocument(page);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&section=${encodeURIComponent("2.1. Setup")}`);

  const note = page.getByRole("status").filter({ hasText: "This passage is in" });
  await expect(note).toContainText("2.1. Setup");
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
});

test("the section note belongs to its paper and yields to a found page", async ({ page }) => {
  await mockSampleDocument(page);
  const other = "99999999-9999-9999-9999-999999999999";
  // Section for a paper that isn't the one open: no note.
  await page.goto(`/projects/${PROJECT_ID}?paper=${other}&section=Results`);
  // Wait for the (fallback) paper to be open before asserting no note:
  // "count is 0" would otherwise pass before anything had rendered.
  await expect(page.getByLabel("Current page")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/This passage is in/)).toHaveCount(0);
  // A page was found: the jump is enough, no note.
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=1&section=Results`);
  await expect(page.getByLabel("Current page")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/This passage is in/)).toHaveCount(0);
});
