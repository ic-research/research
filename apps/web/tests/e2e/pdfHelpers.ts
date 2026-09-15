import path from "path";
import type { Page } from "@playwright/test";

export const FIXTURE_PDF = path.join(__dirname, "..", "fixtures", "sample.pdf");
export const DOCUMENT_ID = "11111111-1111-1111-1111-111111111111";
export const EXPECTED_TEXT = "Attention mechanisms allow models to focus on relevant context.";

export async function mockSampleDocument(page: Page, documentId = DOCUMENT_ID) {
  await page.route(`**/api/documents/${documentId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: documentId,
        title: "Sample Paper",
        ingestion_status: "ready",
        page_count: 1,
        normalized_content_url: `/api/documents/${documentId}/file`,
      }),
    });
  });

  await page.route(`**/api/documents/${documentId}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: FIXTURE_PDF });
  });
}

export async function openSample(page: Page, documentId = DOCUMENT_ID) {
  await mockSampleDocument(page, documentId);
  await page.goto(`/documents/${documentId}`);
  await page.locator(".react-pdf__Page canvas").first().waitFor({ state: "visible", timeout: 15000 });
}

export async function waitForPdfText(page: Page, snippet = "Attention") {
  await page.locator(".react-pdf__Page canvas").first().waitFor({ state: "visible", timeout: 15000 });
  await page.waitForFunction(
    (text) => {
      const spans = document.querySelectorAll(
        ".react-pdf__Page__textContent span, .react-pdf__Page__textLayer span, .textLayer span",
      );
      return [...spans].some((el) => (el.textContent ?? "").includes(text));
    },
    snippet,
    { timeout: 20000 },
  );
}

export async function selectSamplePassage(page: Page) {
  await waitForPdfText(page);

  await page.evaluate((snippet) => {
    const span = [...document.querySelectorAll(
      ".react-pdf__Page__textContent span, .react-pdf__Page__textLayer span, .textLayer span",
    )].find((el) => (el.textContent ?? "").includes(snippet));
    if (!span) throw new Error("PDF text layer span not found");
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
  }, "Attention");
}
