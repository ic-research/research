import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/007-citations-references, T012/T013: clicking a citation in Write
// opens its source in Paper peek at the cited page, or explains that the
// source is gone. T017: a citation inserted by hand behaves the same way.
const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";
const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");
const REMOVED_DOCUMENT_ID = "99999999-9999-9999-9999-999999999999";

async function mockArticleCitingPage(page: Page, documentId: string, citedPage: number) {
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        content:
          "<p>Ternary quantization represents weights using only three levels." +
          `<span class="citation" data-citation="1" data-doc="${documentId}" data-page="${citedPage}">[1]</span></p>`,
        updated_at: new Date().toISOString(),
        references: [
          { number: 1, document_id: documentId, page: citedPage, snippet: "Ternary…", source_excerpt_id: null },
        ],
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });
}

test("clicking a citation opens Paper peek at the cited page", async ({ page }) => {
  await mockSampleDocument(page);
  // A 5-page paper, so landing on page 4 proves an actual jump rather than
  // the viewer's default first page.
  await page.route(`**/api/documents/${DOCUMENT_ID}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: MULTIPAGE_PDF });
  });
  await mockArticleCitingPage(page, DOCUMENT_ID, 4);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const peek = page.getByRole("button", { name: "Paper peek" });
  await expect(peek).toHaveAttribute("aria-pressed", "false");

  await page.getByLabel("article-editor").locator("span.citation").click();

  await expect(peek).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("a citation whose paper was removed explains why instead of opening nothing", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticleCitingPage(page, REMOVED_DOCUMENT_ID, 2);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByLabel("article-editor").locator("span.citation").click();

  await expect(page.getByText("This citation's source is no longer in this project.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Paper peek" })).toHaveAttribute("aria-pressed", "false");
});

test("the evaluation lists factual claims that have no citation", async ({ page }) => {
  await mockSampleDocument(page);
  const updatedAt = new Date().toISOString();
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        content: "<p>Dropless routing increases memory use.</p>",
        updated_at: updatedAt,
        references: [],
        evaluation: {
          coverage_gaps: [],
          unsupported_claims: [],
          uncited_claims: ["Dropless routing increases memory use."],
          overall_assessment: "One claim is not cited.",
          stale: false,
        },
        pending_proposal: null,
      }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByRole("tab", { name: "Review" }).click();

  const review = page.getByRole("tabpanel", { name: "Review" });
  await expect(review.getByText("Claims without a citation")).toBeVisible();
  await expect(review.getByText("Dropless routing increases memory use.")).toBeVisible();
  await expect(review.getByText(/No coverage gaps/)).toHaveCount(0);
});

/** The multi-page paper, with a detail response that reports its real page
 * count (the shared mock says 1), plus an article whose saves are echoed
 * back with references read off the saved markers — the server's own
 * sync_references() is covered by the backend tests. */
async function mockManualCitationArticle(page: Page, initialContent: string) {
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

  const saved = { content: initialContent };
  const articleBody = () => {
    const references = [
      ...saved.content.matchAll(/data-citation="(\d+)" data-doc="([^"]+)" data-page="(\d+)"/g),
    ].map(([, number, documentId, citedPage]) => ({
      number: Number(number),
      document_id: documentId,
      page: Number(citedPage),
      snippet: "",
      source_excerpt_id: null,
    }));
    return JSON.stringify({
      id: ARTICLE_ID,
      title: "Draft",
      content: saved.content,
      updated_at: new Date().toISOString(),
      references: references.filter((ref, i) => references.findIndex((r) => r.number === ref.number) === i),
      evaluation: null,
      pending_proposal: null,
    });
  };
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: articleBody() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    saved.content = route.request().postDataJSON()?.content ?? saved.content;
    await route.fulfill({ status: 200, contentType: "application/json", body: articleBody() });
  });
  return saved;
}

async function insertCitationAtEnd(page: Page, citedPage: number) {
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Insert citation" }).click();
  const form = page.getByRole("form", { name: "Insert citation" });
  await expect(form.getByText("of 5")).toBeVisible();
  await form.getByLabel("Page").fill(String(citedPage));
  await form.getByRole("button", { name: "Insert" }).click();
}

test("a citation inserted by hand renders, is listed and opens its page like a generated one", async ({
  page,
}) => {
  await mockSampleDocument(page);
  const saved = await mockManualCitationArticle(page, "<p>A sentence I wrote myself.</p>");

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await insertCitationAtEnd(page, 4);

  const citation = page.getByLabel("article-editor").locator("span.citation");
  await expect(citation).toHaveText("[1]");
  await expect(citation).toHaveAttribute("data-doc", DOCUMENT_ID);
  await expect(citation).toHaveAttribute("data-page", "4");
  await expect.poll(() => saved.content).toContain(`data-doc="${DOCUMENT_ID}" data-page="4"`);
  await expect(page.getByText("Sample Paper — p. 4")).toBeVisible();

  const peek = page.getByRole("button", { name: "Paper peek" });
  await citation.click();
  await expect(peek).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("a manual citation reuses the number of the same source and takes the next one otherwise", async ({
  page,
}) => {
  await mockSampleDocument(page);
  await mockManualCitationArticle(
    page,
    "<p>Generated claim." +
      `<span class="citation" data-citation="1" data-doc="${DOCUMENT_ID}" data-page="4">[1]</span></p>` +
      "<p>My sentence.</p>",
  );

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const citations = page.getByLabel("article-editor").locator("span.citation");
  await expect(citations).toHaveCount(1);

  await insertCitationAtEnd(page, 4);
  await expect(citations).toHaveText(["[1]", "[1]"]);

  await insertCitationAtEnd(page, 2);
  await expect(citations).toHaveText(["[1]", "[1]", "[2]"]);
  await expect(page.getByText("Sample Paper — p. 2")).toBeVisible();
});

test("the page field rejects a page past the end of the paper", async ({ page }) => {
  await mockSampleDocument(page);
  await mockManualCitationArticle(page, "<p>My sentence.</p>");

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.getByRole("button", { name: "Insert citation" }).click();
  const form = page.getByRole("form", { name: "Insert citation" });
  await expect(form.getByText("of 5")).toBeVisible();
  await form.getByLabel("Page").fill("9");
  await expect(form.getByRole("button", { name: "Insert" })).toBeDisabled();
});
