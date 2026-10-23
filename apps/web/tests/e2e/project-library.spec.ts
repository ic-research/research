import { expect, test, type Page } from "@playwright/test";

import { ATTENTION, PROCESSING, SCHRODINGER, samplePapers } from "./libraryMocks";
import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/014-paper-library, User Story 2 (T014): projects use the library.

interface Requests {
  added: string[][];
  removed: string[];
  deleted: string[];
}

/** The project page (one paper, "Sample Paper"), plus a library holding it
 * and the sample papers, of which Attention is in this project too. */
async function openProject(page: Page, papers = libraryWithProjectPapers()): Promise<Requests> {
  const requests: Requests = { added: [], removed: [], deleted: [] };
  await mockSampleDocument(page);
  await page.route("**/api/library", (route) =>
    route.fulfill({ json: { papers, categories: [], unfiled: papers.length } }),
  );
  await page.route(`**/api/projects/${PROJECT_ID}/papers`, (route) => {
    const { document_ids } = route.request().postDataJSON() as { document_ids: string[] };
    requests.added.push(document_ids);
    return route.fulfill({
      json: document_ids.map((id) => {
        const paper = papers.find((p) => p.id === id)!;
        return {
          id,
          title: paper.title,
          project_ids: [PROJECT_ID],
          ingestion_status: "ready",
          last_opened_at: null,
        };
      }),
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/papers/*`, (route) => {
    requests.removed.push(route.request().url().split("/").at(-1)!);
    return route.fulfill({ status: 204 });
  });
  await page.route(`**/api/documents/${DOCUMENT_ID}`, (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    requests.deleted.push(DOCUMENT_ID);
    return route.fulfill({ status: 204 });
  });
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await expect(page.getByRole("button", { name: "Sample Paper" })).toBeVisible();
  return requests;
}

function libraryWithProjectPapers() {
  return [
    {
      ...samplePapers()[3],
      id: DOCUMENT_ID,
      title: "Sample Paper",
      project_ids: [PROJECT_ID],
    },
    ...samplePapers().map((paper) =>
      paper.id === ATTENTION
        ? { ...paper, project_ids: [...(paper.project_ids as string[]), PROJECT_ID] }
        : paper,
    ),
  ];
}

async function openLibraryTab(page: Page) {
  await page.getByRole("button", { name: "Add paper" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a paper" });
  await dialog.getByRole("tab", { name: "From your library" }).click();
  return dialog;
}

test("a project's Add paper offers the library's papers it doesn't have yet", async ({ page }) => {
  await openProject(page);
  const dialog = await openLibraryTab(page);

  const list = dialog.getByRole("list", { name: "Papers in your library" });
  // Not Sample Paper or Attention: they're in this project already.
  await expect(list.getByRole("checkbox")).toHaveCount(3);
  await expect(list).toContainText(
    "CAT-Q: Cost-efficient and Accurate Ternary Quantization for LLMs",
  );
  await expect(list).toContainText("Processing");
  await expect(list).toContainText("Schrödinger · 1926");
  await expect(list).not.toContainText("Attention Is All You Need");
  await expect(dialog.getByRole("searchbox", { name: "Search your library" })).toBeFocused();

  await dialog.getByRole("searchbox").fill("schrodinger");
  await expect(list.getByRole("checkbox")).toHaveCount(1);
  await dialog.getByRole("searchbox").fill("diffusion");
  await expect(list).toContainText("No papers match “diffusion”.");
});

test("chosen library papers are added to the project as they are", async ({ page }) => {
  const requests = await openProject(page);
  const dialog = await openLibraryTab(page);
  const add = dialog.getByRole("button", { name: /^Add/ });
  await expect(add).toBeDisabled();

  await dialog.getByRole("checkbox", { name: /Quantisierung/ }).check();
  await expect(add).toHaveText("Add paper");
  await dialog.getByRole("checkbox", { name: /^CAT-Q/ }).check();
  await expect(dialog).toContainText("2 chosen");
  await add.click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Added 2 papers from your library.")).toBeVisible();
  // In the order they're listed, newest first.
  expect(requests.added).toEqual([[PROCESSING, SCHRODINGER]]);
  await expect(page).toHaveURL(new RegExp(`paper=${PROCESSING}`));
});

test("with nothing left to add, the tab says why", async ({ page }) => {
  const inProject = libraryWithProjectPapers().map((paper) => ({
    ...paper,
    project_ids: [PROJECT_ID],
  }));
  await openProject(page, inProject);
  const dialog = await openLibraryTab(page);
  await expect(dialog).toContainText("Every paper in your library is already in this project.");
  // The other tab is still there.
  await dialog.getByRole("tab", { name: "Upload or link" }).click();
  await expect(dialog.getByText(/Drop a PDF here/)).toBeVisible();
});

test("a paper's menu removes it from this project only", async ({ page }) => {
  const requests = await openProject(page);

  await page.getByRole("button", { name: "Paper actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Open in library" })).toHaveAttribute(
    "href",
    `/library/${DOCUMENT_ID}`,
  );
  await page.getByRole("menuitem", { name: "Remove from project" }).click();

  await expect(
    page.getByText("Removed “Sample Paper” from this project. It's still in your library."),
  ).toBeVisible();
  expect(requests.removed).toEqual([DOCUMENT_ID]);
  expect(requests.deleted).toEqual([]);
});

test("deleting from the library asks first and names the projects", async ({ page }) => {
  const requests = await openProject(page);

  await page.getByRole("button", { name: "Paper actions" }).click();
  await page.getByRole("menuitem", { name: "Delete from library…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete paper" });
  await expect(dialog).toContainText(
    "It's also removed from Sample project, the project that uses it.",
  );
  await expect(dialog).toContainText(
    "To take it out of this project only, use Remove from project.",
  );
  await expect(dialog.getByRole("button", { name: "Keep" })).toBeFocused();
  await dialog.getByRole("button", { name: "Keep" }).click();
  expect(requests.deleted).toEqual([]);

  await page.getByRole("button", { name: "Paper actions" }).click();
  await page.getByRole("menuitem", { name: "Delete from library…" }).click();
  await page
    .getByRole("dialog", { name: "Delete paper" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByText("Deleted “Sample Paper” from your library.")).toBeVisible();
  expect(requests.deleted).toEqual([DOCUMENT_ID]);
  expect(requests.removed).toEqual([]);
});

test("deleting a project says its papers stay in the library", async ({ page }) => {
  await openProject(page);
  await page
    .getByRole("complementary")
    .filter({ hasText: "Your projects" })
    .getByRole("button", { name: "Project actions" })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove project" });
  await expect(dialog).toContainText(
    "Its notes, chat and article are deleted. Its papers stay in your library and in any other project.",
  );
});
