import path from "path";
import type { Page } from "@playwright/test";

export const FIXTURE_PDF = path.join(__dirname, "..", "fixtures", "sample.pdf");
export const DOCUMENT_ID = "11111111-1111-1111-1111-111111111111";
export const PROJECT_ID = "00000000-0000-0000-0000-000000000001";
export const EXPECTED_TEXT = "Attention mechanisms allow models to focus on relevant context.";

export async function mockSampleDocument(
  page: Page,
  documentId = DOCUMENT_ID,
  projectId = PROJECT_ID,
  ingestionStatus: "processing" | "ready" | "failed" = "ready",
) {
  let storedHighlights: unknown[] = [];

  // Chat reads which model answers (specs/013-bedrock-models): one that reads
  // images, unless a test routes it otherwise (later routes win).
  await page.route(`**/api/settings/providers`, async (route) => {
    await route.fulfill({
      json: {
        tasks: { chat: { provider: "openai", model: "gpt-4o", accepts_images: true, follows_default: true } },
        catalog: { chat: [{ id: "openai", label: "OpenAI", models: [] }], embedding: [] },
      },
    });
  });
  await page.route(`**/api/projects`, async (route) => {
    if (route.request().method() === "GET" && route.request().url().replace(/\/$/, "").endsWith("/api/projects")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: projectId,
            title: "Sample project",
            created_at: new Date().toISOString(),
            last_opened_at: null,
          },
        ]),
      });
      return;
    }
    await route.continue();
  });

  await page.route(`**/api/projects/${projectId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: projectId,
        title: "Sample project",
        created_at: new Date().toISOString(),
        last_opened_at: null,
        documents: [
          {
            id: documentId,
            project_id: projectId,
            project_ids: [projectId],
            title: "Sample Paper",
            ingestion_status: ingestionStatus,
            last_opened_at: null,
          },
        ],
      }),
    });
  });

  await page.route(`**/api/documents/${documentId}/highlights`, async (route) => {
    if (route.request().method() === "PUT") {
      storedHighlights = route.request().postDataJSON()?.highlights ?? [];
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ highlights: storedHighlights }),
    });
  });

  await page.route(`**/api/documents/${documentId}`, async (route) => {
    if (route.request().method() === "PATCH") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: documentId,
        project_id: projectId,
            project_ids: [projectId],
        title: "Sample Paper",
        ingestion_status: ingestionStatus,
        page_count: 1,
        normalized_content_url: `/api/documents/${documentId}/file`,
      }),
    });
  });

  await page.route(`**/api/documents/${documentId}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: FIXTURE_PDF });
  });

  await page.route(`**/api/projects/${projectId}/chat`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      return;
    }
    await route.continue();
  });

  await page.route(`**/api/projects/${projectId}/note`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        note_id: "55555555-5555-5555-5555-555555555555",
        content: "",
        updated_at: new Date().toISOString(),
        pending_proposal: null,
      }),
    });
  });

  await page.route(`**/api/projects/${projectId}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "77777777-7777-7777-7777-777777777777",
        title: "",
        content: "",
        updated_at: new Date().toISOString(),
        references: [],
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });
}

export async function openSample(page: Page, documentId = DOCUMENT_ID, projectId = PROJECT_ID) {
  await mockSampleDocument(page, documentId, projectId);
  await page.goto(`/projects/${projectId}?paper=${documentId}`);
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

export async function selectSamplePassage(page: Page, options?: { mouseup?: boolean; snippet?: string }) {
  const snippet = options?.snippet ?? "Attention";
  await waitForPdfText(page, snippet);

  await page.evaluate(async ({ snippet, mouseup }) => {
    const span = [...document.querySelectorAll(
      ".react-pdf__Page__textContent span, .react-pdf__Page__textLayer span, .textLayer span",
    )].find((el) => (el.textContent ?? "").includes(snippet));
    if (!span) throw new Error("PDF text layer span not found");
    // Scrolling the pane closes the selection menu, so let the scroll (and
    // its event) settle before selecting.
    span.scrollIntoView({ block: "center" });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (mouseup) {
      span.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    }
  }, { snippet, mouseup: options?.mouseup !== false });
}
