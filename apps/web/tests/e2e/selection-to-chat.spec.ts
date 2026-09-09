import path from "path";
import { expect, test } from "@playwright/test";

// FR-004/FR-007: selecting text in the PDF viewer must populate the chat input
// with exactly that text, with no manual retyping. The backend is mocked at the
// network layer so this test only needs the frontend dev server running.
const FIXTURE_PDF = path.join(__dirname, "..", "fixtures", "sample.pdf");
const EXPECTED_TEXT = "Attention mechanisms allow models to focus on relevant context.";
const DOCUMENT_ID = "11111111-1111-1111-1111-111111111111";

test("selecting text in the viewer populates the chat input", async ({ page }) => {
  await page.route(`**/api/documents/${DOCUMENT_ID}`, async (route) => {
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

  await page.route(`**/api/documents/${DOCUMENT_ID}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: FIXTURE_PDF });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);

  const textLayerSpan = page.locator(".react-pdf__Page__textContent span").first();
  await textLayerSpan.waitFor({ state: "attached", timeout: 15000 });

  // Programmatic Range selection is more reliable in headless CI than a
  // pixel-precise mouse drag over canvas-rendered text.
  await page.evaluate(() => {
    const span = document.querySelector(".react-pdf__Page__textContent span");
    if (!span) throw new Error("PDF text layer span not found");
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });

  await page.locator(".react-pdf__Page__textContent").first().dispatchEvent("mouseup");

  await expect(page.getByLabel("chat-input")).toHaveValue(EXPECTED_TEXT);
});

test("a still-processing document opens the viewer with chat locked", async ({ page }) => {
  const processingId = "22222222-2222-2222-2222-222222222222";

  await page.route(`**/api/documents/${processingId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: processingId,
        title: "Incoming Paper",
        ingestion_status: "processing",
        page_count: 1,
        normalized_content_url: `/api/documents/${processingId}/file`,
        ingestion_error: null,
      }),
    });
  });

  await page.route(`**/api/documents/${processingId}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: FIXTURE_PDF });
  });

  await page.goto(`/documents/${processingId}`);

  await expect(page.getByText(/Preparing this paper/i)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Chat" })).toBeDisabled();
  await expect(page.getByLabel("chat-input")).toHaveCount(0);
});
