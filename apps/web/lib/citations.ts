import type { CitationStyle } from "@/lib/api";

export interface CitationTarget {
  number: number;
  documentId: string;
  page: number;
}

/**
 * How one citation reads in the editor: "[1]", "(Vaswani et al., 2017,
 * p. 3)", or "(source removed, p. 3)" when the paper is no longer in the
 * project. `names` comes from the API's `citation_display`, which formats
 * everything else; this only joins the pieces, exactly as the exports do
 * (app/articles/citation_style.py `citation_label`), so they can't disagree.
 */
export function citationLabel(
  style: CitationStyle,
  names: Record<string, string>,
  { number, documentId, page }: CitationTarget,
): string {
  if (style === "numbered") return `[${number}]`;
  const name = names[documentId];
  return name ? `(${name}, p. ${page})` : `(source removed, p. ${page})`;
}
