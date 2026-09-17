import { expect, test } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";

async function openStudio(page: import("@playwright/test").Page) {
  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(page.getByRole("link", { name: "Research", exact: true })).toBeVisible();
  await expect(page.getByLabel("article-editor")).toBeVisible();
}

test("Write leaves the companion and opens the studio", async ({ page }) => {
  await mockSampleDocument(page);

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await expect(page.getByRole("tab", { name: "Write" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Notes" })).toBeVisible();
  await page.getByRole("link", { name: "Write" }).click();

  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}/write$`));
  await expect(page.getByRole("link", { name: "Research", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Notes" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Paper peek" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate article" })).toBeVisible();
});

test("generating an article shows the title and body", async ({ page }) => {
  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: ARTICLE_ID,
          title: "",
          content: "",
          updated_at: new Date().toISOString(),
          evaluation: null,
          pending_proposal: null,
        }),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Understanding Attention",
        content: "## Overview\n\nAttention focuses on relevant tokens.",
        updated_at: new Date().toISOString(),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await openStudio(page);
  await page.getByRole("button", { name: "Generate article" }).click();

  await expect(page.getByLabel("article-title")).toHaveValue("Understanding Attention");
  await expect(page.getByLabel("article-editor")).toContainText("Attention focuses on relevant tokens");
  await expect(page.getByLabel("article-editor").locator("h2")).toHaveText("Overview");
});

test("evaluating shows the report, and regenerating flags it stale", async ({ page }) => {
  await mockSampleDocument(page);

  let evaluation: {
    coverage_gaps: string[];
    unsupported_claims: string[];
    overall_assessment: string;
    stale: boolean;
  } | null = null;
  let title = "Draft v1";
  let content = "## Overview\n\nContent.";

  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: ARTICLE_ID,
          title,
          content,
          updated_at: new Date().toISOString(),
          evaluation,
          pending_proposal: null,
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
        content,
        updated_at: new Date().toISOString(),
        evaluation,
        pending_proposal: null,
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

  await openStudio(page);
  await expect(page.getByLabel("article-title")).toHaveValue("Draft v1");

  await page.getByRole("button", { name: "Evaluate" }).first().click();
  await expect(page.getByText("No issues found.")).toBeVisible();

  await page.getByRole("button", { name: "Regenerate" }).click();
  await expect(page.getByLabel("article-title")).toHaveValue("Draft v2");
  await expect(page.getByText(/earlier version of the article/i)).toBeVisible();
});

test("the editor keeps typed text", async ({ page }) => {
  await mockSampleDocument(page);
  let title = "";
  let content = "";
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        content,
        updated_at: new Date().toISOString(),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    const body = route.request().postDataJSON() as { title?: string; content?: string };
    if (body.title !== undefined) title = body.title;
    if (body.content !== undefined) content = body.content;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        content,
        updated_at: new Date().toISOString(),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await openStudio(page);
  await expect(page.getByLabel("Title style")).toBeVisible();
  await expect(page.getByLabel("Font")).toBeVisible();
  await expect(page.getByLabel("Size")).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Color" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bold" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bullet list" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Link" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Insert table" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Insert image" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Find and replace" })).toBeVisible();

  await page.getByLabel("article-title").fill("My draft");
  await page.getByLabel("article-editor").fill("Hello from the editor.");
  await page.getByLabel("Title style").selectOption("1");
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.getByLabel("article-title")).toHaveValue("My draft");
  await expect(page.getByLabel("article-editor")).toContainText("Hello from the editor.");
  await expect(page.getByLabel("article-editor").locator("h1")).toHaveText("Hello from the editor.");
});

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("the editor keeps an inserted image", async ({ page }) => {
  await mockSampleDocument(page);
  let title = "";
  let content = "";
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        content,
        updated_at: new Date().toISOString(),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    const body = route.request().postDataJSON() as { title?: string; content?: string };
    if (body.title !== undefined) title = body.title;
    if (body.content !== undefined) content = body.content;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        content,
        updated_at: new Date().toISOString(),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await openStudio(page);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Insert image" }).click(),
  ]);
  await chooser.setFiles({ name: "figure.png", mimeType: "image/png", buffer: TINY_PNG });
  await expect(page.getByLabel("article-editor").locator("img")).toBeVisible();
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.getByLabel("article-editor").locator("img")).toBeVisible();
});
