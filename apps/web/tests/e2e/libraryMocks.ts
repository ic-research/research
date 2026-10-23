import type { Page } from "@playwright/test";

// specs/014-paper-library: a mocked library, with every state a row can be in.
export const PROJECT_A = "aaaaaaaa-0000-4000-8000-000000000001";
export const PROJECT_B = "aaaaaaaa-0000-4000-8000-000000000002";

export const ATTENTION = "bbbbbbbb-0000-4000-8000-000000000001";
export const SCHRODINGER = "bbbbbbbb-0000-4000-8000-000000000002";
export const PROCESSING = "bbbbbbbb-0000-4000-8000-000000000003";
export const FAILED = "bbbbbbbb-0000-4000-8000-000000000004";

type Paper = Record<string, unknown> & { id: string; title: string };

export function samplePapers(): Paper[] {
  return [
    {
      id: PROCESSING,
      title: "CAT-Q: Cost-efficient and Accurate Ternary Quantization for LLMs",
      authors: null,
      year: null,
      venue: null,
      ingestion_status: "processing",
      ingestion_error: null,
      page_count: 0,
      created_at: "2026-10-22T09:00:00Z",
      last_opened_at: null,
      project_ids: [],
      category_ids: [],
    },
    {
      id: FAILED,
      title: "scan-0042",
      authors: null,
      year: null,
      venue: null,
      ingestion_status: "failed",
      ingestion_error: "This PDF has no text to read. It may be a scan.",
      page_count: 0,
      created_at: "2026-10-20T09:00:00Z",
      last_opened_at: null,
      project_ids: [],
      category_ids: [],
    },
    {
      id: SCHRODINGER,
      title: "Quantisierung als Eigenwertproblem",
      authors: [{ family: "Schrödinger", given: "Erwin" }],
      year: 1926,
      venue: "Annalen der Physik",
      ingestion_status: "ready",
      ingestion_error: null,
      page_count: 18,
      created_at: "2026-10-12T09:00:00Z",
      last_opened_at: "2026-10-21T09:00:00Z",
      project_ids: [PROJECT_B],
      category_ids: [],
    },
    {
      id: ATTENTION,
      title: "Attention Is All You Need",
      authors: [
        { family: "Vaswani", given: "Ashish" },
        { family: "Shazeer", given: "Noam" },
        { family: "Parmar", given: "Niki" },
        { family: "Uszkoreit", given: "Jakob" },
      ],
      year: 2017,
      venue: "NeurIPS",
      ingestion_status: "ready",
      ingestion_error: null,
      page_count: 15,
      created_at: "2026-10-01T09:00:00Z",
      last_opened_at: "2026-10-15T09:00:00Z",
      project_ids: [PROJECT_A, PROJECT_B],
      category_ids: [],
    },
  ];
}

export interface LibraryMock {
  papers: Paper[];
  added: FormData[];
  retried: string[];
  deleted: string[];
}

/** Serves GET /api/library from `papers`, and records adds, retries and
 * deletes, which change what the next GET returns. */
export async function mockLibrary(
  page: Page,
  papers: Paper[] = samplePapers(),
): Promise<LibraryMock> {
  const state: LibraryMock = { papers, added: [], retried: [], deleted: [] };
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

  await page.route("**/api/library", (route) =>
    route.fulfill(json({ papers: state.papers, categories: [], unfiled: state.papers.length })),
  );
  await page.route("**/api/projects", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill(
      json([
        { id: PROJECT_A, title: "CAT-Q", created_at: "2026-10-01T09:00:00Z", last_opened_at: null },
        {
          id: PROJECT_B,
          title: "Reading group",
          created_at: "2026-10-02T09:00:00Z",
          last_opened_at: null,
        },
      ]),
    );
  });
  await page.route("**/api/documents/*/retry", (route) => {
    const id = route.request().url().split("/").at(-2)!;
    state.retried.push(id);
    state.papers = state.papers.map((p) =>
      p.id === id ? { ...p, ingestion_status: "processing", ingestion_error: null } : p,
    );
    return route.fulfill(json({ id, project_ids: [], title: "", ingestion_status: "processing" }));
  });
  await page.route(/\/api\/documents\/[0-9a-f-]+$/, (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    const id = route.request().url().split("/").at(-1)!;
    state.deleted.push(id);
    state.papers = state.papers.filter((p) => p.id !== id);
    return route.fulfill({ status: 204 });
  });
  return state;
}
