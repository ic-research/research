import { Node, mergeAttributes } from "@tiptap/core";

export interface CitationAttributes {
  number: number;
  documentId: string;
  page: number;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    citation: {
      insertCitation: (attrs: CitationAttributes) => ReturnType;
    };
  }
}

/**
 * A citation marker — `[N]` rendered as a <span> styled to look like a
 * superscript, carrying the source document/page as real node attributes
 * so they survive the editor's own parse/serialize round-trip.
 * attach_citations() writes this exact HTML shape server-side after
 * generate (specs/007-citations-references).
 *
 * Deliberately a <span>, not <sup>: the already-registered Superscript
 * mark's parse rule is an unconditional `{ tag: 'sup' }` with no getAttrs
 * check, so it claims every <sup> regardless of this node's priority,
 * silently stripping data-doc/data-page the moment the editor loads the
 * content — confirmed live (a real generated citation round-tripped down
 * to a bare `<sup>[1]</sup>`). TextStyle's span rule, by contrast, rejects
 * a span with no `style` attribute, so `span[data-citation]` is unclaimed.
 * See the .article-prose span.citation rule in globals.css for the visual.
 */
export const Citation = Node.create({
  name: "citation",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      number: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute("data-citation");
          return value ? Number(value) : null;
        },
        renderHTML: (attributes: { number?: number | null }) => ({
          "data-citation": attributes.number,
        }),
      },
      documentId: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-doc"),
        renderHTML: (attributes: { documentId?: string | null }) => ({
          "data-doc": attributes.documentId,
        }),
      },
      page: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute("data-page");
          return value ? Number(value) : null;
        },
        renderHTML: (attributes: { page?: number | null }) => ({
          "data-page": attributes.page,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-citation]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "citation" }), `[${node.attrs.number}]`];
  },

  addCommands() {
    return {
      insertCitation:
        (attrs: CitationAttributes) =>
        ({ chain }) =>
          chain().insertContent({ type: this.name, attrs }).run(),
    };
  },
});
