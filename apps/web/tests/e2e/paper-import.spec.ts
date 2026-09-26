import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/009-arxiv-doi-import, T013: the upload dialog's arXiv/DOI field —
// its label, what a failed import says, the "Open paper" way out of a
// duplicate, and the one-time preprint notice. The API is mocked; the
// import itself is covered by the backend contract tests.
const IMPORTED_ID = "55555555-5555-5555-5555-555555555555";
const OTHER_PAPER_ID = "66666666-6666-6666-6666-666666666666";
const DOI = "10.46298/lmcs-20(1:8)2024";

/** Answers the dialog's POST with `respond`, recording the pasted text. */
async function mockImport(page: Page, respond: { status: number; body: object }) {
  const sent = { url: null as string | null };
  await page.route(`**/api/projects/${PROJECT_ID}/documents`, async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    sent.url = /name="url"\r\n\r\n([^\r]*)/.exec(route.request().postData() ?? "")?.[1] ?? null;
    await route.fulfill({
      status: respond.status,
      contentType: "application/json",
      body: JSON.stringify(respond.body),
    });
  });
  return sent;
}

function imported(title: string, importNote: string | null = null) {
  return {
    id: IMPORTED_ID,
    project_id: PROJECT_ID,
    title,
    ingestion_status: "processing",
    last_opened_at: null,
    import_note: importNote,
  };
}

async function openDialog(page: Page) {
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await page.getByRole("button", { name: "Add paper" }).click();
  await expect(page.getByRole("heading", { name: "Add a paper" })).toBeVisible();
}

async function addByLink(page: Page, pasted: string) {
  await page.getByLabel("arXiv link or DOI").fill(pasted);
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

test("a DOI can be pasted into the link field and lands on the new paper", async ({ page }) => {
  await mockSampleDocument(page, IMPORTED_ID);
  await mockSampleDocument(page);
  const sent = await mockImport(page, { status: 201, body: imported("Deciding Equations") });

  await openDialog(page);
  await expect(page.getByLabel("arXiv link or DOI")).toHaveAttribute("placeholder", /10\.1038/);
  await addByLink(page, DOI);

  await expect(page).toHaveURL(new RegExp(`paper=${IMPORTED_ID}`));
  await expect(page.getByRole("heading", { name: "Add a paper" })).toHaveCount(0);
  expect(sent.url).toBe(DOI);
});

test("a paper with no downloadable copy explains what to do and stays in the dialog", async ({ page }) => {
  await mockSampleDocument(page);
  const message =
    "Couldn't find a copy of this paper that can be downloaded automatically. " +
    "Download the PDF from the publisher and add it as a file.";
  await mockImport(page, { status: 422, body: { error: "no_open_access", message } });

  await openDialog(page);
  await addByLink(page, "10.1038/s41586-021-03819-2");

  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add a paper" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open paper" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`paper=${DOCUMENT_ID}`));

  // Editing the link clears the old message.
  await page.getByLabel("arXiv link or DOI").fill("10.1038/other");
  await expect(page.getByText(message)).toHaveCount(0);
});

test("a paper that's already in the project offers to open it", async ({ page }) => {
  await mockSampleDocument(page, OTHER_PAPER_ID);
  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: PROJECT_ID,
        title: "Sample project",
        created_at: new Date().toISOString(),
        last_opened_at: null,
        documents: [
          { id: DOCUMENT_ID, project_id: PROJECT_ID, title: "Sample Paper", ingestion_status: "ready", last_opened_at: null },
          { id: OTHER_PAPER_ID, project_id: PROJECT_ID, title: "Attention Is All You Need", ingestion_status: "ready", last_opened_at: null },
        ],
      }),
    });
  });
  await mockImport(page, {
    status: 409,
    body: {
      error: "already_in_project",
      message: "“Attention Is All You Need” is already in this project.",
      document_id: OTHER_PAPER_ID,
      title: "Attention Is All You Need",
    },
  });

  await openDialog(page);
  await addByLink(page, "https://arxiv.org/abs/1706.03762");

  const notice = page.getByRole("status").filter({ hasText: "is already in this project" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Open paper" }).click();

  await expect(page.getByRole("heading", { name: "Add a paper" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`paper=${OTHER_PAPER_ID}`));
});

test("a preprint import says so once the paper opens", async ({ page }) => {
  await mockSampleDocument(page, IMPORTED_ID);
  await mockSampleDocument(page);
  const note = "No downloadable copy of the published version was found, so a preprint was added instead.";
  await mockImport(page, { status: 201, body: imported("Preprint title", note) });

  await openDialog(page);
  await addByLink(page, DOI);

  await expect(page).toHaveURL(new RegExp(`paper=${IMPORTED_ID}`));
  await expect(page.getByText(note)).toBeVisible();
});

// T014: from Home, a project is created before the import runs. When the
// import fails, that project is deleted again, so no empty "Untitled
// project" is left behind; a failure inside an existing project must never
// delete it.
const NEW_PROJECT_ID = "77777777-0000-0000-0000-000000000001";

async function mockHome(page: Page, failUpload: (route: import("@playwright/test").Route) => Promise<void>) {
  const state = {
    projects: [] as { id: string; title: string; created_at: string; last_opened_at: null }[],
    deleted: [] as string[],
  };
  await page.route("**/api/desk", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ projects: 0, papers: 0, ready: 0, notes_started: 0, articles_drafted: 0, items: [] }),
    });
  });
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() === "POST") {
      const created = { id: NEW_PROJECT_ID, title: "Untitled project", created_at: new Date().toISOString(), last_opened_at: null };
      state.projects.push(created);
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(created) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state.projects) });
  });
  await page.route(`**/api/projects/${NEW_PROJECT_ID}`, async (route) => {
    if (route.request().method() === "DELETE") {
      state.deleted.push(NEW_PROJECT_ID);
      state.projects = state.projects.filter((p) => p.id !== NEW_PROJECT_ID);
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fallback();
  });
  await page.route(`**/api/projects/${NEW_PROJECT_ID}/documents`, failUpload);
  return state;
}

for (const [label, failUpload] of [
  [
    "the source has no downloadable copy",
    (route: import("@playwright/test").Route) =>
      route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({ error: "no_open_access", message: "Couldn't find a copy of this paper." }),
      }),
  ],
  ["the network drops", (route: import("@playwright/test").Route) => route.abort("connectionfailed")],
] as const) {
  test(`a failed import from Home leaves no empty project when ${label}`, async ({ page }) => {
    const state = await mockHome(page, failUpload);

    await page.goto("/");
    await page.getByRole("button", { name: "Upload" }).first().click();
    await page.getByLabel("arXiv link or DOI").fill("10.1038/s41586-021-03819-2");
    await page.getByRole("button", { name: "Add", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Add a paper" })).toBeVisible();
    await expect(page.locator("form p.text-destructive")).toBeVisible();
    await expect.poll(() => state.deleted).toEqual([NEW_PROJECT_ID]);

    await page.reload();
    await expect(page.getByRole("link", { name: "Untitled project" })).toHaveCount(0);
  });
}

test("a failed import inside a project never deletes that project", async ({ page }) => {
  await mockSampleDocument(page);
  const deletes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") deletes.push(request.url());
  });
  await mockImport(page, { status: 422, body: { error: "no_open_access", message: "No copy." } });

  await openDialog(page);
  await addByLink(page, "10.1038/s41586-021-03819-2");

  await expect(page.getByText("No copy.")).toBeVisible();
  expect(deletes).toEqual([]);
});
