import { expect, test } from "@playwright/test";

// End-to-end verification of Story 3's chat flow (FR-008, FR-010, FR-011):
// submitting a question streams back an answer that lands in history, and a
// failed request preserves the typed question instead of clearing it.
const DOCUMENT_ID = "33333333-3333-3333-3333-333333333333";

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

test("submitting a question shows the answer and clears the input", async ({ page }) => {
  await mockReadyDocument(page);
  await page.route(`**/api/documents/${DOCUMENT_ID}/chat`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      return;
    }
    const sseBody =
      'event: complete\ndata: {"chat_turn_id": "aaaa", "answer": "Self-attention weighs tokens against each other.", "cited_chunk_ids": []}\n\n';
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);

  const chatInput = page.getByLabel("chat-input");
  await chatInput.fill("What is self-attention?");
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.getByText("Self-attention weighs tokens against each other.")).toBeVisible();
  await expect(chatInput).toHaveValue("");
});

test("a failed request shows an inline error and preserves the question", async ({ page }) => {
  await mockReadyDocument(page);
  await page.route(`**/api/documents/${DOCUMENT_ID}/chat`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      return;
    }
    const sseBody =
      'event: error\ndata: {"chat_turn_id": "bbbb", "message": "The model provider timed out."}\n\n';
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);

  const chatInput = page.getByLabel("chat-input");
  await chatInput.fill("What is self-attention?");
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.getByText("The model provider timed out.")).toBeVisible();
  await expect(chatInput).toHaveValue("What is self-attention?");
});

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("attaching an image shows it with the question in the chat window", async ({ page }) => {
  await mockReadyDocument(page);
  await page.route(`**/api/documents/${DOCUMENT_ID}/chat`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      return;
    }
    const sseBody =
      'event: complete\ndata: {"chat_turn_id": "cccc", "answer": "That is a residual block.", "cited_chunk_ids": []}\n\n';
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody });
  });
  await page.route(`**/api/documents/${DOCUMENT_ID}/chat/**`, async (route) => {
    if (route.request().url().includes("/image")) {
      await route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 });
      return;
    }
    await route.continue();
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);

  await page.getByLabel("Attach image").setInputFiles({
    name: "equation.png",
    mimeType: "image/png",
    buffer: PNG_1X1,
  });

  const chatInput = page.getByLabel("chat-input");
  await chatInput.fill("What does this equation mean?");
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.locator(".ml-auto p")).toHaveText("What does this equation mean?");
  await expect(page.getByRole("img", { name: "Attached excerpt 1" })).toBeVisible();
  await expect(page.getByText("That is a residual block.")).toBeVisible();
});

test("selecting text in an answer offers Add to chat and Add to notes", async ({ page }) => {
  const answer = "A Mixture-of-Experts model has several neural networks called experts.";

  await mockReadyDocument(page);
  await page.route(`**/api/documents/${DOCUMENT_ID}/chat`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "aaaa",
          question: "What is MoE?",
          selected_text: null,
          answer,
          status: "complete",
          cited_chunk_ids: [],
          created_at: new Date().toISOString(),
          image_urls: [],
        },
      ]),
    });
  });

  await page.goto(`/documents/${DOCUMENT_ID}`);

  const answerBox = page.locator(".prose-chat");
  await expect(answerBox).toBeVisible();
  await page.evaluate(() => {
    const el = document.querySelector(".prose-chat");
    if (!el) throw new Error("Chat answer not found");
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await answerBox.dispatchEvent("mouseup");

  await expect(page.getByRole("menuitem", { name: "Add to chat" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Add to notes" })).toBeVisible();

  await page.getByRole("menuitem", { name: "Add to chat" }).click();
  await expect(page.getByLabel("chat-input")).toHaveValue(answer);
});
