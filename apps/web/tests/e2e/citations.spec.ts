import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/007-citations-references, T012/T013: clicking a citation in Write
// opens its source in Paper peek at the cited page, or explains that the
// source is gone.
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
