"use client";

import { ExternalLink, Folder, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import { PaperCategoriesChecklist } from "@/components/library/PaperCategoriesChecklist";
import { InlineField } from "@/components/paper/InlineField";
import { useToast } from "@/components/toast/ToastProvider";
import { Popover } from "@/components/ui/Popover";
import {
  DocumentDetail,
  LibraryCategory,
  ProjectSummary,
  addPapersToProject,
  setPaperCategories,
  updateDocumentDetails,
} from "@/lib/api";
import { authorsToText, parseAuthorsText } from "@/lib/authors";
import { categoryName } from "@/lib/library";

type Changes = Parameters<typeof updateDocumentDetails>[1];

const LONG_DATE = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
});

function fullName(author: { family?: string | null; given?: string | null; name?: string | null }) {
  return author.name || [author.given, author.family].filter(Boolean).join(" ");
}

/**
 * A paper's Details tab (specs/014-paper-library, User Story 4, FR-012):
 * every detail edited in place and saved on its own, the DOI and arXiv
 * pages one click away, and the paper's categories and projects.
 */
export function PaperDetails({
  paper,
  categories,
  projects,
  onChanged,
}: {
  paper: DocumentDetail;
  categories: LibraryCategory[];
  projects: ProjectSummary[];
  /** Something was saved: fetch the paper again for its stored values. */
  onChanged: () => void;
}) {
  async function save(changes: Changes): Promise<string | null> {
    try {
      await updateDocumentDetails(paper.id, changes);
    } catch (err) {
      return err instanceof Error ? err.message : "Could not save this detail.";
    }
    onChanged();
    return null;
  }

  // Still being looked up: say so rather than inviting a field to be filled.
  const looking = (known: unknown) =>
    paper.lookup_pending && known == null ? "Looking it up…" : null;
  const authors = paper.authors ?? [];

  return (
    <div className="flex flex-col gap-5">
      <InlineField
        label="Title"
        value={paper.title}
        placeholder="Add a title"
        multiline
        className="font-serif text-[1.0625rem] font-medium leading-snug"
        onSave={(text) => {
          const title = text.trim();
          return title ? save({ title }) : Promise.resolve("A paper needs a title.");
        }}
      />
      <InlineField
        label="Authors"
        value={authorsToText(paper.authors)}
        display={authors.map(fullName).join(", ")}
        placeholder={looking(paper.authors) ?? "Add authors"}
        multiline
        hint="One per line, as Family, Given. An organization goes on a line of its own."
        className="text-sm leading-relaxed"
        onSave={(text) => {
          const parsed = parseAuthorsText(text);
          return "error" in parsed
            ? Promise.resolve(parsed.error)
            : save({ authors: parsed.authors });
        }}
      />
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3">
        <InlineField
          label="Year"
          value={paper.year == null ? "" : String(paper.year)}
          placeholder="Add"
          inputMode="numeric"
          className="text-sm tabular-nums"
          onSave={(text) => {
            const year = text.trim();
            if (year && !/^\d+$/.test(year))
              return Promise.resolve("Year must be a number, like 2017.");
            return save({ year: year ? Number(year) : null });
          }}
        />
        <InlineField
          label="Venue"
          value={paper.venue ?? ""}
          placeholder={looking(paper.venue) ?? "Add a venue"}
          className="text-sm"
          onSave={(text) => save({ venue: text.trim() })}
        />
      </div>
      <InlineField
        label="Abstract"
        value={paper.abstract ?? ""}
        placeholder={looking(paper.abstract) ?? "Add an abstract"}
        multiline
        className="text-[0.8125rem] leading-relaxed"
        onSave={(text) => save({ abstract: text.trim() })}
      />
      <InlineField
        label="DOI"
        value={paper.doi ?? ""}
        placeholder="Add a DOI"
        className="font-mono text-xs [overflow-wrap:anywhere]"
        action={
          paper.doi ? <OutLink href={`https://doi.org/${paper.doi}`} label="Open the DOI" /> : null
        }
        onSave={(text) => save({ doi: text.trim() || null })}
      />
      <InlineField
        label="arXiv ID"
        value={paper.arxiv_id ?? ""}
        placeholder="Add an ID"
        className="font-mono text-xs [overflow-wrap:anywhere]"
        action={
          paper.arxiv_id ? (
            <OutLink href={`https://arxiv.org/abs/${paper.arxiv_id}`} label="Open on arXiv" />
          ) : null
        }
        onSave={(text) => save({ arxiv_id: text.trim() || null })}
      />
      <p className="px-2 text-xs tabular-nums text-muted-foreground">
        {[
          paper.page_count > 0
            ? `${paper.page_count} page${paper.page_count === 1 ? "" : "s"}`
            : null,
          paper.created_at ? `Added ${LONG_DATE.format(new Date(paper.created_at))}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>

      <div className="h-px bg-border" />

      <Categories paper={paper} categories={categories} onChanged={onChanged} />
      <Projects paper={paper} projects={projects} onChanged={onChanged} />
    </div>
  );
}

function OutLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
      className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="px-2">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const ADD_BUTTON =
  "inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Categories({
  paper,
  categories,
  onChanged,
}: {
  paper: DocumentDetail;
  categories: LibraryCategory[];
  onChanged: () => void;
}) {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const ids = paper.category_ids ?? [];
  const filed = categories.filter((category) => ids.includes(category.id));

  async function remove(category: LibraryCategory) {
    try {
      await setPaperCategories(
        paper.id,
        ids.filter((id) => id !== category.id),
      );
      onChanged();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not change this paper's categories.",
        "error",
      );
    }
  }

  return (
    <Section
      title="Categories"
      action={
        <>
          <button
            ref={buttonRef}
            type="button"
            aria-label="Add to a category"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className={ADD_BUTTON}
          >
            <Plus aria-hidden className="h-3 w-3" />
            Add
          </button>
          <Popover
            open={open}
            onClose={() => setOpen(false)}
            anchorRef={buttonRef}
            label={`Categories for ${paper.title}`}
            width={248}
          >
            <PaperCategoriesChecklist
              documentId={paper.id}
              categoryIds={ids}
              categories={categories}
              onChanged={onChanged}
              autoFocus
            />
          </Popover>
        </>
      }
    >
      {filed.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">In no category.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {filed.map((category) => (
            <li
              key={category.id}
              className="inline-flex max-w-full items-center gap-0.5 rounded-[4px] bg-muted py-0.5 pl-2 pr-0.5 text-xs text-foreground"
            >
              <Link
                href={`/library?category=${category.id}`}
                className="truncate hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title={categoryName(category, categories, true)}
              >
                {categoryName(category, categories, true)}
              </Link>
              <button
                type="button"
                aria-label={`Remove from ${category.name}`}
                onClick={() => void remove(category)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Projects({
  paper,
  projects,
  onChanged,
}: {
  paper: DocumentDetail;
  projects: ProjectSummary[];
  onChanged: () => void;
}) {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inIds = paper.project_ids;
  const inProjects = inIds
    .map((id) => projects.find((project) => project.id === id))
    .filter((project): project is ProjectSummary => !!project);
  const others = projects.filter((project) => !inIds.includes(project.id));

  async function add(project: ProjectSummary) {
    setOpen(false);
    try {
      await addPapersToProject(project.id, [paper.id]);
      showToast(`Added to “${project.title}”.`, "success");
      onChanged();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not add this paper to the project.",
        "error",
      );
    }
  }

  return (
    <Section
      title="Projects"
      action={
        <>
          <button
            ref={buttonRef}
            type="button"
            aria-label="Add to a project"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className={ADD_BUTTON}
          >
            <Plus aria-hidden className="h-3 w-3" />
            Add
          </button>
          <Popover
            open={open}
            onClose={() => setOpen(false)}
            anchorRef={buttonRef}
            label="Add to a project"
            width={248}
          >
            {others.length === 0 ? (
              <p className="px-2.5 py-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
                {projects.length === 0 ? "No projects yet." : "It's in every project."}
              </p>
            ) : (
              <div role="menu">
                {others.map((project, index) => (
                  <button
                    key={project.id}
                    type="button"
                    role="menuitem"
                    autoFocus={index === 0}
                    onClick={() => void add(project)}
                    className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  >
                    <Folder aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{project.title}</span>
                  </button>
                ))}
              </div>
            )}
          </Popover>
        </>
      }
    >
      {inProjects.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">In no project.</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {inProjects.map((project) => (
            <li key={project.id}>
              <Link
                href={`/projects/${project.id}?paper=${paper.id}`}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Folder aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{project.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
