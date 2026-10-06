import { Node, mergeAttributes } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import type { CitationStyle } from "@/lib/api";

export interface CitationAttributes {
  number: number;
  documentId: string;
  page: number;
}

export type CitationLabeler = (attrs: CitationAttributes) => string;

interface CitationStorage {
  style: CitationStyle;
  label: CitationLabeler;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    citation: {
      insertCitation: (attrs: CitationAttributes) => ReturnType;
      /** Change how every citation reads (specs/011-author-year-citations)
       * without touching the document: no update event, no autosave, no
       * undo step, and getHTML() still saves `[N]`. */
      setCitationLabels: (style: CitationStyle, label: CitationLabeler) => ReturnType;
    };
  }
}

const numbered: CitationLabeler = (attrs) => `[${attrs.number}]`;
const labelsKey = new PluginKey<DecorationSet>("citationLabels");

function labelDecorations(doc: ProseMirrorNode, label: CitationLabeler): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "citation") {
      // The label rides on a node decoration so a change reaches each node
      // view's update(); its spec, not its DOM attributes, carries it.
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {}, { citationLabel: label(node.attrs as CitationAttributes) }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

function labelFrom(decorations: readonly Decoration[]): string | null {
  for (const decoration of decorations) {
    const value = (decoration.spec as { citationLabel?: string }).citationLabel;
    if (value !== undefined) return value;
  }
  return null;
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
export const Citation = Node.create<Record<string, never>, CitationStorage>({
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

  // What's saved: always `[N]`, whatever the style shows (FR-002).
  renderHTML({ HTMLAttributes, node }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "citation" }), `[${node.attrs.number}]`];
  },

  addStorage() {
    return { style: "numbered", label: numbered };
  },

  // What's shown: the label for the current style. The span keeps the same
  // class and data attributes, so clicking it still opens its page.
  addNodeView() {
    return ({ node, HTMLAttributes, decorations }) => {
      const storage = this.storage;
      const dom = document.createElement("span");
      for (const [key, value] of Object.entries(mergeAttributes(HTMLAttributes, { class: "citation" }))) {
        if (value !== null && value !== undefined) dom.setAttribute(key, String(value));
      }
      const show = (label: string) => {
        dom.textContent = label;
        dom.classList.toggle("citation-author-year", storage.style === "author_year");
      };
      show(labelFrom(decorations) ?? storage.label(node.attrs as CitationAttributes));
      return {
        dom,
        update: (next, nextDecorations) => {
          if (next.type !== node.type || JSON.stringify(next.attrs) !== JSON.stringify(node.attrs)) {
            return false; // attributes changed: let TipTap rebuild the view
          }
          show(labelFrom(nextDecorations) ?? storage.label(next.attrs as CitationAttributes));
          return true;
        },
      };
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin<DecorationSet>({
        key: labelsKey,
        state: {
          init: (_, state) => labelDecorations(state.doc, storage.label),
          apply: (tr, old, _oldState, newState) =>
            tr.docChanged || tr.getMeta(labelsKey) ? labelDecorations(newState.doc, storage.label) : old,
        },
        props: {
          decorations: (state) => labelsKey.getState(state),
        },
      }),
    ];
  },

  addCommands() {
    return {
      insertCitation:
        (attrs: CitationAttributes) =>
        ({ chain }) =>
          chain().insertContent({ type: this.name, attrs }).run(),
      setCitationLabels:
        (style: CitationStyle, label: CitationLabeler) =>
        ({ tr, dispatch }) => {
          this.storage.style = style;
          this.storage.label = label;
          if (dispatch) tr.setMeta(labelsKey, true).setMeta("addToHistory", false);
          return true;
        },
    };
  },
});
