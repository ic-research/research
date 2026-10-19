import { expect, test } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";

async function openStudio(page: import("@playwright/test").Page) {
  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(page.getByRole("link", { name: "Write", exact: true })).toHaveAttribute("aria-current", "page");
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
  await expect(page.getByRole("link", { name: "Write", exact: true })).toHaveAttribute("aria-current", "page");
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
          references: [],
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
        references: [],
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
          references: [],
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
        references: [],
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

  // Evaluate lives in the Review tab, beside its report (Write layout).
  await page.getByRole("tab", { name: "Review" }).click();
  await page.getByRole("button", { name: "Evaluate" }).click();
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
        references: [],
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
        references: [],
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await openStudio(page);
  // The main row: what's used while writing.
  await expect(page.getByLabel("Title style")).toBeVisible();
  await expect(page.getByRole("button", { name: "Bold" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bullet list" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Link" })).toBeVisible();
  // The rest is one click away, in More.
  await expect(page.getByLabel("Font")).toHaveCount(0);
  await page.getByRole("button", { name: "More formatting" }).click();
  const more = page.getByRole("dialog", { name: "More formatting" });
  await expect(more.getByLabel("Font")).toBeVisible();
  await expect(more.getByLabel("Size")).toBeVisible();
  await expect(more.getByRole("radiogroup", { name: "Color" })).toBeVisible();
  await expect(more.getByRole("button", { name: "Insert table" })).toBeVisible();
  await expect(more.getByRole("button", { name: "Insert image" })).toBeVisible();
  await expect(more.getByRole("button", { name: "Find and replace" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toHaveCount(0);

  await page.getByLabel("article-title").fill("My draft");
  await page.getByLabel("article-editor").fill("Hello from the editor.");
  await page.getByLabel("Title style").selectOption("1");
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.getByLabel("article-title")).toHaveValue("My draft");
  await expect(page.getByLabel("article-editor")).toContainText("Hello from the editor.");
  await expect(page.getByLabel("article-editor").locator("h1")).toHaveText("Hello from the editor.");
});

test("a citation's document and page survive an edit and autosave", async ({ page }) => {
  // Regression test for the reason citationNode.ts (a real TipTap Node) had
  // to exist at all: without it, the already-registered Superscript mark's
  // unconditional `{ tag: 'sup' }` parse rule claims any <sup> and silently
  // drops data-doc/data-page, so a citation attach_citations() attached
  // would survive exactly until the researcher's next unrelated edit
  // autosaved it back without them (confirmed live before switching to
  // <span>, which no other registered extension claims).
  await mockSampleDocument(page);
  let title = "Draft";
  let content =
    '<p>Ternary quantization represents weights using only three levels.' +
    '<span class="citation" data-citation="1" data-doc="doc-42" data-page="7">[1]</span> More context.</p>';
  const references = [
    { number: 1, document_id: "doc-42", page: 7, snippet: "Ternary quantization…", source_excerpt_id: "exc-1" },
  ];

  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        content,
        updated_at: new Date().toISOString(),
        references,
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  const saved: { body: { title?: string; content?: string } | null } = { body: null };
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    saved.body = route.request().postDataJSON();
    if (saved.body?.title !== undefined) title = saved.body.title;
    if (saved.body?.content !== undefined) content = saved.body.content;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title,
        content,
        updated_at: new Date().toISOString(),
        references,
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await openStudio(page);
  const editor = page.getByLabel("article-editor");
  await expect(editor.locator("span.citation")).toHaveText("[1]");

  // An edit anywhere in the doc triggers the same debounced autosave that
  // would otherwise re-serialize (and could drop) the citation's attrs.
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Extra sentence.");
  await page.waitForTimeout(1000);

  expect(saved.body?.content).toContain('data-citation="1"');
  expect(saved.body?.content).toContain('data-doc="doc-42"');
  expect(saved.body?.content).toContain('data-page="7"');

  await page.reload();
  const citation = page.getByLabel("article-editor").locator("span.citation");
  await expect(citation).toHaveText("[1]");
  await expect(citation).toHaveAttribute("data-doc", "doc-42");
  await expect(citation).toHaveAttribute("data-page", "7");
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
        references: [],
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
        references: [],
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await openStudio(page);
  await page.getByRole("button", { name: "More formatting" }).click();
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
