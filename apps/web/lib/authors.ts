import type { Author } from "@/lib/api";

/**
 * Authors as the "Edit details" dialog shows them, one per line
 * (specs/011-author-year-citations, plan.md decision 7): "Family, Given"
 * for a person, a trailing comma for a person with one name ("Plato,"),
 * and no comma for an organization ("World Health Organization").
 */
export function authorsToText(authors: Author[] | null | undefined): string {
  return (authors ?? [])
    .map((author) => {
      if (author.name) return author.name;
      return author.given ? `${author.family}, ${author.given}` : `${author.family},`;
    })
    .join("\n");
}

export type ParsedAuthors = { authors: Author[] } | { error: string };

export function parseAuthorsText(text: string): ParsedAuthors {
  const authors: Author[] = [];
  const lines = text.split("\n");
  for (const [index, raw] of lines.entries()) {
    const line = raw.split(/\s+/).join(" ").trim();
    if (!line) continue;
    const comma = line.indexOf(",");
    if (comma === -1) {
      authors.push({ name: line });
      continue;
    }
    const family = line.slice(0, comma).trim();
    const given = line.slice(comma + 1).trim();
    if (!family) return { error: `Line ${index + 1} needs a family name before the comma.` };
    authors.push(given ? { family, given } : { family });
  }
  return { authors };
}
