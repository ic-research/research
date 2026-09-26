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

test("selecting text can append the passage to notes and records its source", async ({ page }) => {
  const noteId = "44444444-4444-4444-4444-444444444444";
  let noteContent = "";
  // A plain `let` reassigned only inside the route callback below defeats
  // TypeScript's narrowing at the assertions after it (it sees the
  // declared union at the callback, but a stray `never` at the read site
  // on some TS versions) — a mutable holder object sidesteps that.
  const captured: { body: { quoted_text?: string; document_id?: string; page?: number } | null } = {
    body: null,
  };

  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/note`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: noteId,
        content: noteContent,
        updated_at: new Date().toISOString(),
        pending_proposal: null,
      }),
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/notes/quote`, async (route) => {
    captured.body = route.request().postDataJSON();
    noteContent = `${captured.body?.quoted_text ?? ""}\n`;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: noteId,
        content: noteContent,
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
  expect(captured.body).toMatchObject({ quoted_text: EXPECTED_TEXT, document_id: DOCUMENT_ID });
  expect(typeof captured.body?.page).toBe("number");
});

test("a still-processing document opens the viewer with chat locked", async ({ page }) => {
  const processingId = "22222222-2222-2222-2222-222222222222";
  await mockSampleDocument(page, processingId, PROJECT_ID, "processing");
  await page.goto(`/projects/${PROJECT_ID}?paper=${processingId}`);

  await expect(page.getByText(/Preparing this paper/i)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Chat" })).toBeDisabled();
  await expect(page.getByLabel("chat-input")).toHaveCount(0);
});
