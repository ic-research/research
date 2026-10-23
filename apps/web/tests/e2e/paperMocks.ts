import path from "path";
import type { Page } from "@playwright/test";

import { PROJECT_A, PROJECT_B, TERNARY, sampleCategories } from "./libraryMocks";

// specs/014-paper-library: a mocked paper for its own screen (T012, T013).

export const PAPER = "eeeeeeee-0000-4000-8000-000000000001";
export const SAMPLE_PDF = path.join(__dirname, "..", "fixtures", "sample.pdf");
export const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");

type Paper = Record<string, unknown>;

export function samplePaper(overrides: Paper = {}): Paper {
  return {
    id: PAPER,
    project_ids: [PROJECT_A],
    title: "Attention Is All You Need",
    ingestion_status: "ready",
    page_count: 15,
    normalized_content_url: `/api/documents/${PAPER}/file`,
    ingestion_error: null,
    authors: [
      { family: "Vaswani", given: "Ashish", name: null },
      { family: "Shazeer", given: "Noam", name: null },
    ],
    year: 2017,
    venue: null,
    abstract: "The dominant sequence transduction models are based on recurrent networks.",
    doi: "10.48550/arxiv.1706.03762",
    arxiv_id: "1706.03762",
    created_at: "2026-10-01T09:00:00Z",
    category_ids: [TERNARY],
    lookup_pending: false,
    ...overrides,
  };
}

export interface PaperMock {
  paper: Paper;
  patches: Paper[];
  categoryPuts: string[][];
  projectAdds: string[];
  retried: number;
  /** Detail reads so far. */
  reads: number;
  /** The paper's highlights, as the viewer last saved them (T013). */
  highlights: Highlight[];
  highlightPuts: Highlight[][];
  /** The paper's own notes (T013). */
  note: string;
  notePuts: string[];
}

export interface Highlight {
  id: string;
  page_number: number;
  boxes: { top: number; left: number; width: number; height: number }[];
  color: string;
  thickness: number;
  text?: string | null;
}

/** A highlight on `page`, `top` of the way down it. */
export function highlight(
  id: string,
  page: number,
  top: number,
  text: string | null,
  color = "teal",
): Highlight {
  return {
    id,
    page_number: page,
    boxes: [{ top, left: 0.12, width: 0.5, height: 0.02 }],
    color,
    thickness: 2,
    text,
  };
}

export async function mockPaper(
  page: Page,
  paper: Paper = samplePaper(),
  pdf = SAMPLE_PDF,
  extras: { highlights?: Highlight[]; note?: string } = {},
): Promise<PaperMock> {
  const state: PaperMock = {
    paper,
    patches: [],
    categoryPuts: [],
    projectAdds: [],
    retried: 0,
    reads: 0,
    highlights: extras.highlights ?? [],
    highlightPuts: [],
    note: extras.note ?? "",
    notePuts: [],
  };
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

  await page.route(`**/api/documents/${PAPER}`, (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Paper;
      if (typeof body.doi === "string" && !body.doi.includes("/")) {
        return route.fulfill(
          json(
            {
              error: "invalid_doi",
              message: "That isn't a DOI. A DOI looks like 10.1038/nature14539.",
            },
            422,
          ),
        );
      }
      state.patches.push(body);
      const doi =
        typeof body.doi === "string"
          ? body.doi.replace(/^https?:\/\/doi\.org\//, "").toLowerCase()
          : undefined;
      state.paper = { ...state.paper, ...body, ...(doi !== undefined ? { doi } : {}) };
      return route.fulfill(json({ ...state.paper }));
    }
    state.reads += 1;
    return route.fulfill(json(state.paper));
  });
  await page.route(`**/api/documents/${PAPER}/file`, (route) =>
    route.fulfill({ status: 200, contentType: "application/pdf", path: pdf }),
  );
  await page.route(`**/api/documents/${PAPER}/note`, (route) => {
    if (route.request().method() === "PUT") {
      const { content } = route.request().postDataJSON() as { content: string };
      state.notePuts.push(content);
      state.note = content;
    }
    return route.fulfill(
      json({ content: state.note, updated_at: state.note ? "2026-10-23T09:00:00Z" : null }),
    );
  });
  await page.route(`**/api/documents/${PAPER}/highlights`, (route) => {
    if (route.request().method() === "PUT") {
      const { highlights } = route.request().postDataJSON() as { highlights: Highlight[] };
      state.highlightPuts.push(highlights);
      state.highlights = highlights;
    }
    return route.fulfill(json({ highlights: state.highlights }));
  });
  await page.route(`**/api/documents/${PAPER}/status`, (route) =>
    route.fulfill(
      json({
        ingestion_status: state.paper.ingestion_status,
        ingestion_error: state.paper.ingestion_error,
      }),
    ),
  );
  await page.route(`**/api/documents/${PAPER}/retry`, (route) => {
    state.retried += 1;
    state.paper = { ...state.paper, ingestion_status: "processing", ingestion_error: null };
    return route.fulfill(json(state.paper));
  });
  await page.route(`**/api/documents/${PAPER}/categories`, (route) => {
    const { category_ids } = route.request().postDataJSON() as { category_ids: string[] };
    state.categoryPuts.push(category_ids);
    state.paper = { ...state.paper, category_ids };
    return route.fulfill(json({ category_ids }));
  });
  await page.route("**/api/library", (route) =>
    route.fulfill(
      json({
        papers: [],
        categories: sampleCategories().map((c) => ({ ...c, paper_count: 0 })),
        unfiled: 0,
      }),
    ),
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
  await page.route("**/api/projects/*/papers", (route) => {
    const project = route.request().url().split("/").at(-2)!;
    state.projectAdds.push(project);
    state.paper = {
      ...state.paper,
      project_ids: [...(state.paper.project_ids as string[]), project],
    };
    return route.fulfill(json([state.paper]));
  });
  return state;
}
