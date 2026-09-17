import { expect, test } from "@playwright/test";

import {
  DOCUMENT_ID,
  EXPECTED_TEXT,
  PROJECT_ID,
  mockSampleDocument,
  openSample,
  selectSamplePassage,
} from "./pdfHelpers";

test("selecting text offers Add to chat and fills the input after choosing it", async ({ page }) => {
  await openSample(page);
  await selectSamplePassage(page);

  await expect(page.getByRole("menuitem", { name: "Add to chat" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Add to notes" })).toBeVisible();
  await expect(page.getByLabel("chat-input")).toHaveValue("");

  await page.getByRole("menuitem", { name: "Add to chat" }).click();
  await expect(page.getByLabel("chat-input")).toHaveValue(EXPECTED_TEXT);
});

test("selecting text can append the passage to notes", async ({ page }) => {
  const noteId = "44444444-4444-4444-4444-444444444444";

  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/note`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: noteId,
        content: "",
        updated_at: new Date().toISOString(),
        pending_proposal: null,
      }),
    });
  });
  await page.route(`**/api/notes/${noteId}`, async (route) => {
    const posted = route.request().postDataJSON() as { content?: string };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: noteId,
        content: posted.content ?? "",
        updated_at: new Date().toISOString(),
        pending_proposal: null,
      }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await selectSamplePassage(page);
  await page.getByRole("menuitem", { name: "Add to notes" }).click();

  await expect(page.getByRole("tab", { name: "Notes" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("notes-editor")).toHaveValue(`${EXPECTED_TEXT}\n`);
});

test("a still-processing document opens the viewer with chat locked", async ({ page }) => {
  const processingId = "22222222-2222-2222-2222-222222222222";
  await mockSampleDocument(page, processingId, PROJECT_ID, "processing");
  await page.goto(`/projects/${PROJECT_ID}?paper=${processingId}`);

  await expect(page.getByText(/Preparing this paper/i)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Chat" })).toBeDisabled();
  await expect(page.getByLabel("chat-input")).toHaveCount(0);
});
