import { Node, mergeAttributes } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import type { CitationStyle } from "@/lib/api";
import { groupCitations, type GroupMarker, type Segment } from "@/lib/citationGroups";

export interface CitationAttributes {
  number: number;
  documentId: string;
  page: number;
}

/** How a run of adjacent citations reads (specs/012-merged-citations): one
 * segment per marker, in document order. A lone citation is a run of one. */
export type CitationGrouper = (markers: GroupMarker[]) => Segment[];

interface CitationStorage {
  style: CitationStyle;
  group: CitationGrouper;
}

/** What a citation's node decoration carries to its node view. */
interface SegmentSpec {
  citationSegment: Segment;
  /** The first segment of its group (author-year keeps a space before it). */
  first: boolean;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    citation: {
      insertCitation: (attrs: CitationAttributes) => ReturnType;
      /** Change how every citation reads (specs/011-author-year-citations)
       * without touching the document: no update event, no autosave, no
       * undo step, and getHTML() still saves `[N]`. */
      setCitationLabels: (style: CitationStyle, group: CitationGrouper) => ReturnType;
    };
  }
}

const numbered: CitationGrouper = (markers) => groupCitations(markers, "numbered", {}, {});
const labelsKey = new PluginKey<DecorationSet>("citationLabels");

type Run = { citations: { node: ProseMirrorNode; pos: number }[]; gaps: { from: number; to: number }[] };

/** Groups each paragraph's runs of adjacent citations: citations with only
 * plain whitespace between them. Formatted whitespace, text, a line break or
 * any other node ends a run, as in the exports (app/articles/export.py). */
function labelDecorations(doc: ProseMirrorNode, group: CitationGrouper): DecorationSet {
  const decorations: Decoration[] = [];

  const close = (run: Run) => {
    if (run.citations.length === 0) return;
    const markers = run.citations.map(({ node }) => node.attrs as CitationAttributes);
    const segments = group(markers);
    run.citations.forEach(({ node, pos }, index) => {
      // The segment rides on a node decoration so a change reaches each node
      // view's update(); its spec, not its DOM attributes, carries it.
      const spec: SegmentSpec = { citationSegment: segments[index], first: index === 0 };
      decorations.push(Decoration.node(pos, pos + node.nodeSize, {}, spec));
    });
    // Connectors carry their own spaces, so the whitespace between grouped
    // citations is hidden (and stays in the saved article).
    for (const gap of run.gaps) decorations.push(Decoration.inline(gap.from, gap.to, { class: "citation-gap" }));
  };

  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true;
    let run: Run = { citations: [], gaps: [] };
    let pendingGaps: Run["gaps"] = [];
    block.forEach((child, offset) => {
      const pos = blockPos + 1 + offset;
      if (child.type.name === "citation") {
        if (run.citations.length > 0) run.gaps.push(...pendingGaps);
        pendingGaps = [];
        run.citations.push({ node: child, pos });
        return;
      }
      if (child.isText && run.citations.length > 0 && !child.text?.trim() && child.marks.length === 0) {
        pendingGaps.push({ from: pos, to: pos + child.nodeSize });
        return;
      }
      close(run);
      run = { citations: [], gaps: [] };
      pendingGaps = [];
    });
    close(run);
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

function segmentFrom(decorations: readonly Decoration[]): SegmentSpec | null {
  for (const decoration of decorations) {
    const spec = decoration.spec as Partial<SegmentSpec>;
    if (spec.citationSegment) return spec as SegmentSpec;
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
    return { style: "numbered", group: numbered };
  },

  // What's shown: this marker's segment of its group in the current style.
  // The span's data attributes name the citation the segment *shows*, which
  // in a sorted group may be another marker's (specs/012, FR-005): the
  // click handler reads them, so clicking opens what's shown.
  addNodeView() {
    return ({ node, HTMLAttributes, decorations }) => {
      const storage = this.storage;
      const dom = document.createElement("span");
      for (const [key, value] of Object.entries(mergeAttributes(HTMLAttributes, { class: "citation" }))) {
        if (value !== null && value !== undefined) dom.setAttribute(key, String(value));
      }
      const show = (own: ProseMirrorNode, spec: SegmentSpec | null) => {
        const segment = spec?.citationSegment ?? storage.group([own.attrs as CitationAttributes])[0];
        const target = segment.target ?? (own.attrs as CitationAttributes);
        dom.textContent = segment.text;
        dom.setAttribute("data-citation", String(target.number));
        dom.setAttribute("data-doc", target.documentId);
        dom.setAttribute("data-page", String(target.page));
        dom.classList.toggle("citation-author-year", storage.style === "author_year");
        dom.classList.toggle("citation-continued", spec ? !spec.first : false);
        // A duplicate, or a number inside a range: nothing to show or click.
        dom.classList.toggle("citation-hidden", segment.text === "");
      };
      show(node, segmentFrom(decorations));
      return {
        dom,
        update: (next, nextDecorations) => {
          if (next.type !== node.type || JSON.stringify(next.attrs) !== JSON.stringify(node.attrs)) {
            return false; // attributes changed: let TipTap rebuild the view
          }
          show(next, segmentFrom(nextDecorations));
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
          init: (_, state) => labelDecorations(state.doc, storage.group),
          // Every document change regroups, so typing between two citations
          // splits their group and inserting one next to another joins them
          // at once (specs/012, FR-007).
          apply: (tr, old, _oldState, newState) =>
            tr.docChanged || tr.getMeta(labelsKey) ? labelDecorations(newState.doc, storage.group) : old,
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
        (style: CitationStyle, group: CitationGrouper) =>
        ({ tr, dispatch }) => {
          this.storage.style = style;
          this.storage.group = group;
          if (dispatch) tr.setMeta(labelsKey, true).setMeta("addToHistory", false);
          return true;
        },
    };
  },
});
