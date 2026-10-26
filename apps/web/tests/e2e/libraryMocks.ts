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

export interface Category {
  id: string;
  name: string;
  parent_id: string | null;
}

export interface LibraryMock {
  papers: Paper[];
  categories: Category[];
  /** Category requests, as "METHOD /path body". */
  requests: string[];
  added: FormData[];
  retried: string[];
  deleted: string[];
  /** Papers added to projects, as [projectId, documentIds] (T017). */
  projectAdds: [string, string[]][];
}

/** Serves GET /api/library from `papers`, and records adds, retries and
 * deletes, which change what the next GET returns. */
export async function mockLibrary(
  page: Page,
  papers: Paper[] = samplePapers(),
  categories: Category[] = [],
): Promise<LibraryMock> {
  const state: LibraryMock = {
    papers,
    categories,
    added: [],
    retried: [],
    deleted: [],
    requests: [],
    projectAdds: [],
  };
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

  await page.route("**/api/library", (route) => route.fulfill(json(libraryBody(state))));
  // No imports unless a test serves its own (specs/015, the library's strip).
  await page.route("**/api/imports", (route) =>
    route.request().method() === "GET" ? route.fulfill(json([])) : route.fallback(),
  );
  await mockCategories(page, state);
  await page.route("**/api/projects/*/papers", (route) => {
    const project = route.request().url().split("/").at(-2)!;
    const { document_ids } = route.request().postDataJSON() as { document_ids: string[] };
    state.projectAdds.push([project, document_ids]);
    state.papers = state.papers.map((p) =>
      document_ids.includes(p.id) && !(p.project_ids as string[]).includes(project)
        ? { ...p, project_ids: [...(p.project_ids as string[]), project] }
        : p,
    );
    return route.fulfill(json(state.papers.filter((p) => document_ids.includes(p.id))));
  });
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

export const QUANTIZATION = "dddddddd-0000-4000-8000-000000000001";
export const TERNARY = "dddddddd-0000-4000-8000-000000000002";
export const BINARY = "dddddddd-0000-4000-8000-000000000003";
export const READING_LIST = "dddddddd-0000-4000-8000-000000000004";

export function sampleCategories(): Category[] {
  return [
    { id: QUANTIZATION, name: "Quantization", parent_id: null },
    { id: TERNARY, name: "Ternary", parent_id: QUANTIZATION },
    { id: BINARY, name: "Binary", parent_id: QUANTIZATION },
    { id: READING_LIST, name: "Reading list", parent_id: null },
  ];
}

/** Papers filed as `{paperId: [categoryIds]}`. */
export function filed(papers: Paper[], filing: Record<string, string[]>): Paper[] {
  return papers.map((paper) => ({ ...paper, category_ids: filing[paper.id] ?? [] }));
}

/** The tree in the API's order, with counts that take in subcategories once. */
function libraryBody(state: LibraryMock) {
  const byName = [...state.categories].sort((a, b) => a.name.localeCompare(b.name));
  const tree = byName
    .filter((c) => !c.parent_id)
    .flatMap((parent) => [parent, ...byName.filter((c) => c.parent_id === parent.id)]);
  const count = (category: Category) => {
    const ids = new Set([
      category.id,
      ...state.categories.filter((c) => c.parent_id === category.id).map((c) => c.id),
    ]);
    return state.papers.filter((p) => (p.category_ids as string[]).some((id) => ids.has(id)))
      .length;
  };
  return {
    papers: state.papers,
    categories: tree.map((c) => ({ ...c, paper_count: count(c) })),
    unfiled: state.papers.filter((p) => (p.category_ids as string[]).length === 0).length,
  };
}

async function mockCategories(page: Page, state: LibraryMock) {
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  const taken = (name: string, parentId: string | null, besides?: string) =>
    state.categories.some(
      (c) =>
        c.parent_id === parentId && c.name.toLowerCase() === name.toLowerCase() && c.id !== besides,
    );
  const refusal = (name: string, parentId: string | null) => {
    const parent = state.categories.find((c) => c.id === parentId);
    return json(
      {
        error: "name_taken",
        message: parent
          ? `“${parent.name}” already has a subcategory called “${name}”.`
          : `There's already a category called “${name}”.`,
      },
      422,
    );
  };
  const record = (method: string, path: string, body?: string | null) =>
    state.requests.push(`${method} ${path}${body ? ` ${body}` : ""}`);

  await page.route("**/api/categories", (route) => {
    const body = route.request().postDataJSON() as { name: string; parent_id: string | null };
    record("POST", "/api/categories", route.request().postData());
    if (taken(body.name, body.parent_id)) return route.fulfill(refusal(body.name, body.parent_id));
    const category = { id: crypto.randomUUID(), name: body.name, parent_id: body.parent_id };
    state.categories.push(category);
    return route.fulfill(json({ ...category, paper_count: 0 }, 201));
  });
  await page.route(/\/api\/categories\/[0-9a-f-]+$/, (route) => {
    const id = route.request().url().split("/").at(-1)!;
    const method = route.request().method();
    record(method, `/api/categories/${id}`, route.request().postData());
    const category = state.categories.find((c) => c.id === id)!;
    if (method === "DELETE") {
      const gone = new Set([
        id,
        ...state.categories.filter((c) => c.parent_id === id).map((c) => c.id),
      ]);
      state.categories = state.categories.filter((c) => !gone.has(c.id));
      state.papers = state.papers.map((p) => ({
        ...p,
        category_ids: (p.category_ids as string[]).filter((c) => !gone.has(c)),
      }));
      return route.fulfill({ status: 204 });
    }
    const { name } = route.request().postDataJSON() as { name: string };
    if (taken(name, category.parent_id, id))
      return route.fulfill(refusal(name, category.parent_id));
    category.name = name;
    return route.fulfill(json({ ...category, paper_count: 0 }));
  });
  await page.route("**/api/categories/*/papers", (route) => {
    const id = route.request().url().split("/").at(-2)!;
    record("POST", `/api/categories/${id}/papers`, route.request().postData());
    const { document_ids } = route.request().postDataJSON() as { document_ids: string[] };
    state.papers = state.papers.map((p) =>
      document_ids.includes(p.id) && !(p.category_ids as string[]).includes(id)
        ? { ...p, category_ids: [...(p.category_ids as string[]), id] }
        : p,
    );
    const category = state.categories.find((c) => c.id === id)!;
    return route.fulfill(json({ ...category, paper_count: 0 }));
  });
  await page.route("**/api/documents/*/categories", (route) => {
    const id = route.request().url().split("/").at(-2)!;
    record("PUT", `/api/documents/${id}/categories`, route.request().postData());
    const { category_ids } = route.request().postDataJSON() as { category_ids: string[] };
    state.papers = state.papers.map((p) => (p.id === id ? { ...p, category_ids } : p));
    return route.fulfill(json({ category_ids }));
  });
}
