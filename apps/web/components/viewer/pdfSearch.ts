import type { PDFDocumentProxy } from "pdfjs-dist";
import { pdfjs } from "react-pdf";

import { type PctBox } from "@/components/viewer/pdfGeometry";

export type SearchHit = { pageNumber: number; boxes: PctBox[] };

type PdfTextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
};

function isPdfTextItem(item: unknown): item is PdfTextItem {
  return typeof item === "object" && item !== null && "str" in item && "transform" in item;
}

function itemBox(
  item: PdfTextItem,
  viewport: { width: number; height: number; transform: number[] },
): PctBox {
  const tx = pdfjs.Util.transform(viewport.transform, item.transform);
  const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 12;
  const ascent = fontHeight * 0.8;
  const left = tx[4];
  const top = tx[5] - ascent;
  const width = item.width || 0;
  return {
    left: left / viewport.width,
    top: top / viewport.height,
    width: width / viewport.width,
    height: ascent / viewport.height,
  };
}

function boxesForSpan(
  items: PdfTextItem[],
  parts: string[],
  start: number,
  end: number,
  viewport: { width: number; height: number; transform: number[] },
): PctBox[] {
  const boxes: PctBox[] = [];
  let cursor = 0;
  for (let i = 0; i < items.length; i++) {
    const len = parts[i].length;
    const itemStart = cursor;
    const itemEnd = cursor + len;
    cursor = itemEnd;
    if (len === 0 || itemEnd <= start || itemStart >= end) continue;
    const full = itemBox(items[i], viewport);
    const localStart = Math.max(0, start - itemStart);
    const localEnd = Math.min(len, end - itemStart);
    boxes.push({
      top: full.top,
      left: full.left + full.width * (localStart / len),
      width: full.width * ((localEnd - localStart) / len),
      height: full.height,
    });
  }
  return boxes.filter((box) => box.width > 0 && box.height > 0);
}

function textLayers(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll(".react-pdf__Page__textContent, .react-pdf__Page__textLayer, .textLayer")] as HTMLElement[];
}

function collectTextNodes(root: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeValue) nodes.push(node as Text);
    node = walker.nextNode();
  }
  return nodes;
}

function locate(nodes: Text[], parts: string[], charIndex: number): { node: Text; offset: number } | null {
  let remaining = charIndex;
  for (let i = 0; i < nodes.length; i++) {
    const len = parts[i].length;
    if (remaining < len || (remaining === len && i === nodes.length - 1)) {
      return { node: nodes[i], offset: Math.min(remaining, len) };
    }
    remaining -= len;
  }
  return null;
}

/** Find non-overlapping query matches in already-rendered pdf.js text layers. */
export function findQueryRanges(root: HTMLElement, query: string, caseSensitive: boolean): Range[] {
  const needleRaw = query.trim();
  if (!needleRaw) return [];
  const needle = caseSensitive ? needleRaw : needleRaw.toLowerCase();
  const ranges: Range[] = [];

  for (const layer of textLayers(root)) {
    const nodes = collectTextNodes(layer);
    if (nodes.length === 0) continue;
    const parts = nodes.map((item) => item.nodeValue ?? "");
    const haystack = caseSensitive ? parts.join("") : parts.join("").toLowerCase();
    let from = 0;
    while (from <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, from);
      if (idx < 0) break;
      const start = locate(nodes, parts, idx);
      const end = locate(nodes, parts, idx + needle.length);
      if (start && end) {
        try {
          const range = document.createRange();
          range.setStart(start.node, start.offset);
          range.setEnd(end.node, end.offset);
          ranges.push(range);
        } catch {
          /* detached text layer during a remount */
        }
      }
      from = idx + Math.max(1, needle.length);
    }
  }
  return ranges;
}

const FIND_HIT = "pdf-find-hit";
const FIND_HIT_ACTIVE = "pdf-find-hit-active";
const CSS_FIND = "pdf-find";
const CSS_FIND_ACTIVE = "pdf-find-active";

type TextSlice = { node: Text; start: number; end: number; hitIndex: number };

function slicesFromRange(range: Range, hitIndex: number): TextSlice[] {
  const slices: TextSlice[] = [];
  const ancestor = range.commonAncestorContainer;
  const root = ancestor instanceof Element ? ancestor : ancestor.parentElement;
  if (!root) return slices;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    const text = node as Text;
    const len = text.nodeValue?.length ?? 0;
    if (len === 0) {
      node = walker.nextNode();
      continue;
    }
    try {
      if (range.comparePoint(text, 0) === 1 || range.comparePoint(text, len) === -1) {
        node = walker.nextNode();
        continue;
      }
    } catch {
      node = walker.nextNode();
      continue;
    }
    const start = text === range.startContainer ? range.startOffset : 0;
    const end = text === range.endContainer ? range.endOffset : len;
    if (end > start) slices.push({ node: text, start, end, hitIndex });
    node = walker.nextNode();
  }
  return slices;
}

function wrapTextSlice(node: Text, start: number, end: number, hitIndex: number, active: boolean) {
  const len = node.nodeValue?.length ?? 0;
  if (end <= start || start >= len) return;
  const clampedEnd = Math.min(end, len);
  let match = node;
  if (start > 0) match = node.splitText(start);
  if (clampedEnd - start < (match.nodeValue?.length ?? 0)) match.splitText(clampedEnd - start);
  const parent = match.parentNode;
  if (!parent) return;
  const span = document.createElement("span");
  span.className = active ? `${FIND_HIT} ${FIND_HIT_ACTIVE}` : FIND_HIT;
  span.dataset.searchHit = String(hitIndex);
  parent.insertBefore(span, match);
  span.appendChild(match);
}

/** Unwrap previous find marks so the text layer can be searched again. */
export function clearTextLayerHighlights(root: HTMLElement) {
  for (const el of [...root.querySelectorAll(`.${FIND_HIT}`)]) {
    const parent = el.parentNode;
    if (!parent) continue;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
    parent.normalize();
  }
}

/**
 * Paint find matches on the pdf.js text-layer glyphs themselves (same approach
 * as Mozilla's viewer). Overlay boxes from getClientRects sit off the canvas
 * because those spans are scaleX-transformed.
 */
export function applyTextLayerHighlights(
  root: HTMLElement,
  query: string,
  caseSensitive: boolean,
): number {
  clearTextLayerHighlights(root);
  const ranges = findQueryRanges(root, query, caseSensitive);
  const slices: TextSlice[] = [];
  ranges.forEach((range, hitIndex) => {
    slices.push(...slicesFromRange(range, hitIndex));
  });
  for (let i = slices.length - 1; i >= 0; i--) {
    const slice = slices[i];
    wrapTextSlice(slice.node, slice.start, slice.end, slice.hitIndex, false);
  }
  return ranges.length;
}

export function setActiveTextLayerHighlight(root: HTMLElement, activeIndex: number) {
  const active = String(activeIndex);
  for (const el of root.querySelectorAll(`.${FIND_HIT}`)) {
    el.classList.toggle(FIND_HIT_ACTIVE, el.getAttribute("data-search-hit") === active);
  }
}

export function supportsCssHighlights(): boolean {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function";
}

/** Lightning CSS rejects ::highlight(), so the find colours live here. */
function ensurePdfFindHighlightStyle() {
  if (typeof document === "undefined" || document.getElementById("pdf-find-highlight-style")) return;
  const style = document.createElement("style");
  style.id = "pdf-find-highlight-style";
  style.textContent = [
    "::highlight(pdf-find){color:transparent;background-color:rgb(250 204 21 / 0.35)}",
    "::highlight(pdf-find-active){color:transparent;background-color:rgb(249 115 22 / 0.45)}",
  ].join("");
  document.head.appendChild(style);
}

export function applyCssSearchHighlights(ranges: Range[], activeIndex: number) {
  ensurePdfFindHighlightStyle();
  const rest = new Highlight();
  const active = new Highlight();
  ranges.forEach((range, index) => {
    if (index === activeIndex) active.add(range);
    else rest.add(range);
  });
  CSS.highlights.set(CSS_FIND, rest);
  CSS.highlights.set(CSS_FIND_ACTIVE, active);
}

export function clearCssSearchHighlights() {
  CSS.highlights.delete(CSS_FIND);
  CSS.highlights.delete(CSS_FIND_ACTIVE);
}

/** Search extracted PDF strings so find works even before the DOM text layer settles. */
export async function findQueryHits(
  pdf: PDFDocumentProxy,
  query: string,
  caseSensitive: boolean,
): Promise<SearchHit[]> {
  const needleRaw = query.trim();
  if (!needleRaw) return [];
  const needle = caseSensitive ? needleRaw : needleRaw.toLowerCase();

  const pageHits = await Promise.all(
    Array.from({ length: pdf.numPages }, async (_, index) => {
      const pageNumber = index + 1;
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: PdfTextItem[] = [];
      for (const item of content.items) {
        if (isPdfTextItem(item)) items.push(item);
      }
      const parts = items.map((item) => (caseSensitive ? item.str : item.str.toLowerCase()));
      const haystack = parts.join("");
      const hits: SearchHit[] = [];
      let from = 0;
      while (from <= haystack.length - needle.length) {
        const idx = haystack.indexOf(needle, from);
        if (idx < 0) break;
        hits.push({
          pageNumber,
          boxes: boxesForSpan(items, parts, idx, idx + needle.length, viewport),
        });
        from = idx + Math.max(1, needle.length);
      }
      return hits;
    }),
  );

  return pageHits.flat();
}
