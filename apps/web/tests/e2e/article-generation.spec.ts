import { expect, test } from "@playwright/test";

// FR-001-FR-014: generate -> view, evaluate -> see report (+ staleness after
// regenerate), and revise-one-section flows. Backend mocked at the network
// layer so this only needs the frontend dev server.
const DOCUMENT_ID = "66666666-6666-6666-6666-666666666666";
const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";

function mockReadyDocument(page: import("@playwright/test").Page) {
  return page.route(`**/api/documents/${DOCUMENT_ID}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: DOCUMENT_ID,
        title: "Sample Paper",
        ingestion_status: "ready",
        page_count: 1,
        normalized_content_url: `/api/documents/${DOCUMENT_ID}/file`,
      }),
    });
  });
}

function mockEmptyChatAndNote(page: import("@playwright/test").Page) {
  return Promise.all([
    page.route(`**/api/documents/${DOCUMENT_ID}/chat`, async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      } else {
        await route.continue();
      }
    }),
    page.route(`**/api/documents/${DOCUMENT_ID}/note`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          note_id: "88888888-8888-8888-8888-888888888888",
          content: "Attention lets the model focus.",
          updated_at: new Date().toISOString(),
          pending_proposal: null,
        }),
      });
    }),
  ]);
}

test("generating an article shows the title and sections", async ({ page }) => {
  await mockReadyDocument(page);
  await mockEmptyChatAndNote(page);
  await page.route(`**/api/documents/${DOCUMENT_ID}/article`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Understanding Attention",
        sections: [{ heading: "Overview", content: "Attention focuses on relevant tokens." }],
        updated_at: new Date().toISOString(),
        evaluation: null,
      }),
    });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);
  await page.getByRole("tab", { name: "Write" }).click();
  await page.getByRole("button", { name: "Generate article" }).click();

  await expect(page.getByRole("heading", { name: "Understanding Attention" })).toBeVisible();
  await expect(page.getByText("Attention focuses on relevant tokens.")).toBeVisible();
});

test("evaluating shows the report, and regenerating flags it stale", async ({ page }) => {
  await mockReadyDocument(page);
  await mockEmptyChatAndNote(page);

  let evaluation: { coverage_gaps: string[]; unsupported_claims: string[]; overall_assessment: string; stale: boolean } | null = null;
  let title = "Draft v1";

  await page.route(`**/api/documents/${DOCUMENT_ID}/article`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: ARTICLE_ID,
          title,
          sections: [{ heading: "Overview", content: "Content." }],
          updated_at: new Date().toISOString(),
          evaluation,
        }),
      });
      return;
    }
    title = "Draft v2";
    if (evaluation) evaluation = { ...evaluation, stale: true };
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        sections: [{ heading: "Overview", content: "Content." }],
        updated_at: new Date().toISOString(),
        evaluation,
      }),
    });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}/evaluate`, async (route) => {
    evaluation = {
      coverage_gaps: [],
      unsupported_claims: [],
      overall_assessment: "No issues found.",
      stale: false,
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(evaluation) });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);
  await page.getByRole("tab", { name: "Write" }).click();
  await expect(page.getByRole("heading", { name: "Draft v1" })).toBeVisible();

  await page.getByRole("button", { name: "Evaluate" }).click();
  await expect(page.getByText("No issues found.")).toBeVisible();

  await page.getByRole("button", { name: "Regenerate" }).click();
  await expect(page.getByRole("heading", { name: "Draft v2" })).toBeVisible();
  await expect(page.getByText(/earlier version of the article/i)).toBeVisible();
});

test("revising a section updates only that section", async ({ page }) => {
  await mockReadyDocument(page);
  await mockEmptyChatAndNote(page);

  await page.route(`**/api/documents/${DOCUMENT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        sections: [
          { heading: "Intro", content: "Original intro." },
          { heading: "Body", content: "Original body." },
        ],
        updated_at: new Date().toISOString(),
        evaluation: null,
      }),
    });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}/sections/0/revise`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        sections: [
          { heading: "Intro", content: "Revised intro." },
          { heading: "Body", content: "Original body." },
        ],
        updated_at: new Date().toISOString(),
        evaluation: null,
      }),
    });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);
  await page.getByRole("tab", { name: "Write" }).click();
  await expect(page.getByText("Original intro.")).toBeVisible();

  await page.getByRole("button", { name: "Revise this section" }).first().click();
  await page.getByPlaceholder(/optional instruction/i).fill("make it punchier");
  await page.getByRole("button", { name: "Submit" }).click();

  await expect(page.getByText("Revised intro.")).toBeVisible();
  await expect(page.getByText("Original body.")).toBeVisible();
});
