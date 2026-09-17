import { expect, test } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

const NOTE_ID = "55555555-5555-5555-5555-555555555555";

async function openNotes(page: import("@playwright/test").Page) {
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await page.getByRole("tab", { name: "Notes" }).click();
}

test("a note autosaves and reloading shows the same content", async ({ page }) => {
  let savedContent = "";
  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/note`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: NOTE_ID,
        content: savedContent,
        updated_at: new Date().toISOString(),
        pending_proposal: null,
      }),
    });
  });
  await page.route(`**/api/notes/${NOTE_ID}`, async (route) => {
    const body = route.request().postDataJSON();
    savedContent = body.content;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ note_id: NOTE_ID, content: savedContent, updated_at: new Date().toISOString() }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await page.getByRole("tab", { name: "Notes" }).click();
  const notesEditor = page.getByLabel("notes-editor");
  await notesEditor.fill("Attention lets the model focus.");
  await page.waitForTimeout(1000);

  await page.reload();
  await page.getByRole("tab", { name: "Notes" }).click();
  await expect(page.getByLabel("notes-editor")).toHaveValue("Attention lets the model focus.");
});

test("propose then accept merges the suggestion into the note", async ({ page }) => {
  const original = "Attention lets the model focus.";
  const suggestion = " on the most relevant tokens.";
  let content = original;
  let pendingProposal: { selected_passage: string; suggestion: string } | null = null;

  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/note`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: NOTE_ID,
        content,
        updated_at: new Date().toISOString(),
        pending_proposal: pendingProposal,
      }),
    });
  });
  await page.route(`**/api/notes/${NOTE_ID}/extend`, async (route) => {
    pendingProposal = { selected_passage: original, suggestion };
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(pendingProposal),
    });
  });
  await page.route(`**/api/notes/${NOTE_ID}/proposal/accept`, async (route) => {
    content = original + suggestion;
    pendingProposal = null;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ note_id: NOTE_ID, content, updated_at: new Date().toISOString() }),
    });
  });

  await openNotes(page);
  const notesEditor = page.getByLabel("notes-editor");
  await expect(notesEditor).toHaveValue(original);
  await notesEditor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, el.value.length));
  await page.getByRole("button", { name: "Extend selection" }).click();

  await expect(page.getByText(suggestion.trim())).toBeVisible();
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(notesEditor).toHaveValue(original + suggestion);
});

test("propose then discard leaves the note untouched", async ({ page }) => {
  const original = "Attention lets the model focus.";
  const suggestion = " on the most relevant tokens.";
  let pendingProposal: { selected_passage: string; suggestion: string } | null = null;

  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/note`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: NOTE_ID,
        content: original,
        updated_at: new Date().toISOString(),
        pending_proposal: pendingProposal,
      }),
    });
  });
  await page.route(`**/api/notes/${NOTE_ID}/extend`, async (route) => {
    pendingProposal = { selected_passage: original, suggestion };
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(pendingProposal),
    });
  });
  await page.route(`**/api/notes/${NOTE_ID}/proposal/discard`, async (route) => {
    pendingProposal = null;
    await route.fulfill({ status: 204, body: "" });
  });

  await openNotes(page);
  const notesEditor = page.getByLabel("notes-editor");
  await notesEditor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, el.value.length));
  await page.getByRole("button", { name: "Extend selection" }).click();

  await expect(page.getByText(suggestion.trim())).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByText(suggestion.trim())).not.toBeVisible();
  await expect(notesEditor).toHaveValue(original);
});
