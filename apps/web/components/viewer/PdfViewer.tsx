"use client";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { CircleAlert, Trash2 } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Document, Page, pdfjs } from "react-pdf";

import { SelectionMenu, menuPositionForRange } from "@/components/viewer/SelectionMenu";
import {
  HIGHLIGHT_COLORS,
  highlighterCursorValue,
  type HighlightColorId,
  ViewerToolbar,
} from "@/components/viewer/ViewerToolbar";
import {
  type Box,
  type PctBox,
  boxFromPoints,
  boxesToPct,
  captureRegion,
  deleteButtonAnchor,
  mergeSelectionRects,
  pageElementForRange,
  pctBoxSetsOverlap,
  pointIn,
  pointInPctBox,
} from "@/components/viewer/pdfGeometry";
import {
  applyCssSearchHighlights,
  applyTextLayerHighlights,
  clearCssSearchHighlights,
  clearTextLayerHighlights,
  findQueryHits,
  findQueryRanges,
  setActiveTextLayerHighlight,
  supportsCssHighlights,
  type SearchHit,
} from "@/components/viewer/pdfSearch";
import { getDocumentHighlights, putDocumentHighlights, type StoredHighlight } from "@/lib/api";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const PDF_DOCUMENT_OPTIONS = {
  standardFontDataUrl: "/standard_fonts/",
  cMapUrl: "/cmaps/",
  cMapPacked: true,
  wasmUrl: "/wasm/",
};

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.15;
const DEFAULT_SCALE = 1;
const DOCUMENT_LOADING = <p className="text-sm text-muted-foreground">Loading document...</p>;
const HIGHLIGHT_AUTOSAVE_MS = 750;

type SavedHighlight = {
  id: string;
  pageNumber: number;
  boxes: PctBox[];
  color: HighlightColorId;
  thickness: number;
  text?: string | null;
};

// A highlight's text, for listing it (the API cuts it at 2000 characters).
const HIGHLIGHT_TEXT_LIMIT = 2000;
// How long a highlight chosen from a list pulses on its page.
const HIGHLIGHT_PULSE_MS = 1600;
// How long to wait for that highlight's page to render.
const HIGHLIGHT_FIND_MS = 10_000;
// After scrolling to it, when to check it's still in view.
const HIGHLIGHT_SETTLE_CHECKS_MS = [500, 1200, 2500];

function toSavedHighlight(mark: StoredHighlight): SavedHighlight {
  const color = HIGHLIGHT_COLORS.some((item) => item.id === mark.color)
    ? (mark.color as HighlightColorId)
    : HIGHLIGHT_COLORS[0].id;
  return {
    id: mark.id,
    pageNumber: mark.page_number,
    boxes: mark.boxes,
    color,
    thickness: mark.thickness,
    text: mark.text ?? null,
  };
}

function toStoredHighlight(item: SavedHighlight): StoredHighlight {
  return {
    id: item.id,
    page_number: item.pageNumber,
    boxes: item.boxes,
    color: item.color,
    thickness: item.thickness,
    text: item.text ?? null,
  };
}

function downloadName(fileName: string): string {
  const trimmed = fileName.trim() || "paper";
  return trimmed.toLowerCase().endsWith(".pdf") ? trimmed : `${trimmed}.pdf`;
}

function highlightedDownloadName(fileName: string): string {
  const original = downloadName(fileName);
  return `${original.slice(0, -4)}-highlighted.pdf`;
}

function colorCss(id: HighlightColorId): string {
  return HIGHLIGHT_COLORS.find((color) => color.id === id)?.css ?? HIGHLIGHT_COLORS[0].css;
}

/**
 * Renders a PDF with pdf.js's real text layer so selection still yields
 * copyable text (FR-003, FR-004). Native ::selection on that layer is choppy
 * (one box per glyph span), so we hide it and paint merged line bars instead.
 *
 * 100% zoom is "fit the page to the pane width" so a two-column paper is
 * readable on first open; zoom then multiplies that fitted width.
 */
export function PdfViewer({
  documentId,
  fileUrl,
  fileName = "paper",
  initialPage,
  jumpRequest,
  onTextSelected,
  onAddToNotes,
  onRegionCaptured,
  askEnabled = true,
  notesFromSelection = false,
  onHighlightsChange,
  focusHighlight,
}: {
  documentId?: string;
  fileUrl: string;
  fileName?: string;
  /** Jump here once the document has loaded — e.g. a citation click asking
   * for a specific page (specs/007-citations-references, T012). Re-applies
   * whenever this changes, even without the document itself changing (two
   * citations into the same paper), but only once per (documentId, page)
   * pair — it's an initial jump, not a lock the researcher's own scrolling
   * would fight. */
  initialPage?: number;
  /** Bump to jump to `initialPage` again even though it hasn't changed —
   * e.g. the same citation clicked twice, after the researcher scrolled
   * away in between. */
  jumpRequest?: number;
  onTextSelected: (text: string) => void;
  onAddToNotes: (text: string, page: number) => void;
  onRegionCaptured: (file: File) => void;
  askEnabled?: boolean;
  /** With Ask off, still offer Add to notes for a selection (a paper's own
   * screen, specs/014-paper-library, T018). */
  notesFromSelection?: boolean;
  /** The paper's highlights whenever they change, once they've loaded
   * (specs/014-paper-library, T013: the paper's Highlights tab). */
  onHighlightsChange?: (highlights: StoredHighlight[]) => void;
  /** Scroll to this highlight and pulse it; bump `request` to do it again. */
  focusHighlight?: { id: string; request: number };
}) {
  const [numPages, setNumPages] = useState<number>(0);
  // Which document `numPages` describes. Right after `documentId` changes,
  // numPages still belongs to the previous paper until the new one loads.
  const [loadedDocumentId, setLoadedDocumentId] = useState<string | undefined>(undefined);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageDraft, setPageDraft] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(DEFAULT_SCALE);
  const [paneWidth, setPaneWidth] = useState(0);
  const [highlightRects, setHighlightRects] = useState<Box[]>([]);
  const [savedHighlights, setSavedHighlights] = useState<SavedHighlight[]>([]);
  // The saved highlights couldn't be loaded (after retries): saving stays off
  // so new marks can't overwrite ones that never loaded. Bumping
  // highlightsLoadAttempt ("Try again") loads them again.
  // Which paper it applies to, so the notice doesn't follow you to the next paper.
  const [highlightsUnavailableFor, setHighlightsUnavailableFor] = useState<string | null>(null);
  const [highlightsLoadAttempt, setHighlightsLoadAttempt] = useState(0);
  const highlightsUnavailable = documentId != null && highlightsUnavailableFor === documentId;
  const [highlightMode, setHighlightMode] = useState(false);
  const [highlightMenuOpen, setHighlightMenuOpen] = useState(false);
  const [highlightColor, setHighlightColor] = useState<HighlightColorId>("teal");
  const [highlightThickness, setHighlightThickness] = useState(2);
  const [showHighlights, setShowHighlights] = useState(true);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(null);
  const [pulsingHighlightId, setPulsingHighlightId] = useState<string | null>(null);
  const [highlightsLoaded, setHighlightsLoaded] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findIndex, setFindIndex] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [findBusy, setFindBusy] = useState(false);
  const [textReady, setTextReady] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [captureMode, setCaptureMode] = useState(false);
  const [cropStart, setCropStart] = useState<{ x: number; y: number } | null>(null);
  const [cropCurrent, setCropCurrent] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ text: string; top: number; left: number; page: number } | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const pagePaneRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const captureModeRef = useRef(false);
  const highlightModeRef = useRef(false);
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const onRegionCapturedRef = useRef(onRegionCaptured);
  const editingPageRef = useRef(false);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const documentOptions = useRef(PDF_DOCUMENT_OPTIONS).current;
  const searchGenRef = useRef(0);
  const findRangesRef = useRef<Range[]>([]);
  const highlightsReadyRef = useRef(false);
  const skipHighlightSaveRef = useRef(true);
  const appliedInitialPageKeyRef = useRef<string | null>(null);
  const pendingJumpRef = useRef<number | null>(null);
  const onTextLayerReady = useCallback(() => {
    setTextReady((n) => n + 1);
  }, []);
  const onDocumentLoadSuccess = useCallback((pdf: PDFDocumentProxy) => {
    pdfRef.current = pdf;
    setNumPages(pdf.numPages);
    setLoadedDocumentId(documentId);
    setCurrentPage((page) => Math.min(Math.max(1, page), pdf.numPages));
    setPageDraft((draft) =>
      String(Math.min(Math.max(1, Number.parseInt(draft, 10) || 1), pdf.numPages)),
    );
  }, [documentId]);
  const onDocumentLoadError = useCallback(() => {
    setError("Could not load this document in the viewer.");
  }, []);
  const closeHighlight = useCallback(() => {
    setHighlightMode(false);
    setHighlightMenuOpen(false);
  }, []);
  captureModeRef.current = captureMode;
  highlightModeRef.current = highlightMode;
  onRegionCapturedRef.current = onRegionCaptured;
  const onHighlightsChangeRef = useRef(onHighlightsChange);
  useEffect(() => {
    onHighlightsChangeRef.current = onHighlightsChange;
  });

  useEffect(() => {
    if (!askEnabled) {
      setCaptureMode(false);
      setMenu(null);
    }
  }, [askEnabled]);

  useEffect(() => {
    setCurrentPage(1);
    setPageDraft("1");
    setScale(DEFAULT_SCALE);
    setSavedHighlights([]);
    setHighlightsLoaded(false);
    setSelectedHighlightId(null);
    setHighlightMode(false);
    setHighlightMenuOpen(false);
    setHits([]);
    setReloadNonce(0);
    highlightsReadyRef.current = false;
    skipHighlightSaveRef.current = true;
    appliedInitialPageKeyRef.current = null;
    pendingJumpRef.current = null;

    if (!documentId) {
      highlightsReadyRef.current = true;
    }
  }, [fileUrl, documentId]);

  // Loads the saved highlights, retrying on failure. Until a load succeeds,
  // highlightsReadyRef stays false, so the save effect writes nothing: a
  // failed load used to turn saving on, and the next mark then replaced the
  // saved ones (which never loaded) with only what was on screen. Marks
  // drawn meanwhile stay on screen and are merged in once a load succeeds.
  // Separate from the reset effect above, so "Try again" doesn't wipe them.
  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    let retryTimer: number | undefined;
    const retryDelaysMs = [2000, 5000];

    const load = (attempt: number) => {
      getDocumentHighlights(documentId)
        .then((marks) => {
          if (cancelled) return;
          setHighlightsUnavailableFor(null);
          setSavedHighlights((current) => {
            const loaded = marks.map(toSavedHighlight);
            if (current.length === 0) {
              // Nothing drawn yet: the state now equals what's saved, so there's
              // nothing to save. (Saving here sent an empty list on every load
              // of a paper with no marks.)
              skipHighlightSaveRef.current = true;
              return loaded;
            }
            // Marks drawn before the saved ones arrived: keep both and save
            // them. A new array, so the save effect runs. Returning `current`
            // itself made React skip the update, so those marks were never
            // saved, and keeping only them would have dropped the saved marks.
            skipHighlightSaveRef.current = false;
            return [...loaded, ...current];
          });
          highlightsReadyRef.current = true;
          setHighlightsLoaded(true);
        })
        .catch(() => {
          if (cancelled) return;
          if (attempt < retryDelaysMs.length) {
            retryTimer = window.setTimeout(() => load(attempt + 1), retryDelaysMs[attempt]);
            return;
          }
          setHighlightsUnavailableFor(documentId);
        });
    };

    load(0);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [fileUrl, documentId, highlightsLoadAttempt]);

  useEffect(() => {
    // Wait for this document's own page count: clamping against the
    // previous paper's count sent a switch back to a 5-page paper's page 4
    // to page 1, and marked the jump as done.
    if (!initialPage || !documentId || numPages === 0 || loadedDocumentId !== documentId) return;
    const key = `${documentId}:${initialPage}:${jumpRequest ?? 0}`;
    if (appliedInitialPageKeyRef.current === key) return;
    appliedInitialPageKeyRef.current = key;
    const target = Math.min(numPages, Math.max(1, initialPage));
    pendingJumpRef.current = target;
    // The scroll-synced page indicator picks the new page up on its own.
    contentRef.current?.querySelector(`[data-page-number="${target}"]`)?.scrollIntoView({ block: "start" });
  }, [initialPage, jumpRequest, documentId, numPages, loadedDocumentId]);

  // Page heights are only known once each page's canvas renders, so a jump
  // made at load time lands short as the pages above the target grow.
  // Re-scroll to the target after each page render until every page up to
  // it has laid out, then let go.
  useEffect(() => {
    const target = pendingJumpRef.current;
    const content = contentRef.current;
    if (target == null || !content) return;
    content.querySelector(`[data-page-number="${target}"]`)?.scrollIntoView({ block: "start" });
    const settled = Array.from({ length: target }, (_, i) =>
      content.querySelector(`[data-page-number="${i + 1}"] canvas`),
    ).every(Boolean);
    if (settled) pendingJumpRef.current = null;
  }, [textReady]);

  // The researcher scrolling or clicking the paper themselves always wins
  // over a still-settling jump.
  useEffect(() => {
    const pane = pagePaneRef.current;
    if (!pane) return;
    const cancel = () => {
      pendingJumpRef.current = null;
    };
    pane.addEventListener("wheel", cancel, { passive: true });
    pane.addEventListener("touchstart", cancel, { passive: true });
    pane.addEventListener("pointerdown", cancel);
    pane.addEventListener("keydown", cancel);
    return () => {
      pane.removeEventListener("wheel", cancel);
      pane.removeEventListener("touchstart", cancel);
      pane.removeEventListener("pointerdown", cancel);
      pane.removeEventListener("keydown", cancel);
    };
  }, [numPages]);

  useEffect(() => {
    if (!documentId || !highlightsReadyRef.current) return;
    if (skipHighlightSaveRef.current) {
      skipHighlightSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void putDocumentHighlights(documentId, savedHighlights.map(toStoredHighlight));
    }, HIGHLIGHT_AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [documentId, savedHighlights]);

  // The host lists the paper's highlights (specs/014-paper-library, T013):
  // only once they've loaded, so an empty list means there are none.
  useEffect(() => {
    if (!highlightsLoaded) return;
    onHighlightsChangeRef.current?.(savedHighlights.map(toStoredHighlight));
  }, [highlightsLoaded, savedHighlights]);

  // A highlight chosen from that list: scroll to it and pulse it. Its page may
  // still be rendering, so it's looked for until it appears, for a while: a
  // busy machine can take seconds to render a long paper's later pages. Pages
  // still being sized can then push it out of view again, so it's checked a
  // few more times, unless the reader scrolls in the meantime.
  const focusId = focusHighlight?.id;
  const focusRequest = focusHighlight?.request;
  useEffect(() => {
    if (!focusId || numPages === 0) return;
    let frame = 0;
    const giveUpAt = performance.now() + HIGHLIGHT_FIND_MS;
    let pulseTimer: number | undefined;
    const settleTimers: number[] = [];
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pane = pagePaneRef.current;
    const markNow = () =>
      contentRef.current?.querySelector<HTMLElement>(`[data-highlight-id="${CSS.escape(focusId)}"]`);
    const inView = (mark: HTMLElement) => {
      if (!pane) return true;
      const box = mark.getBoundingClientRect();
      const view = pane.getBoundingClientRect();
      return box.bottom > view.top && box.top < view.bottom;
    };
    const stopSettling = () => settleTimers.splice(0).forEach((timer) => window.clearTimeout(timer));
    const find = () => {
      setShowHighlights(true);
      const mark = markNow();
      if (!mark) {
        if (performance.now() < giveUpAt) frame = requestAnimationFrame(find);
        return;
      }
      mark.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      setPulsingHighlightId(focusId);
      pulseTimer = window.setTimeout(() => setPulsingHighlightId(null), HIGHLIGHT_PULSE_MS);
      for (const delay of HIGHLIGHT_SETTLE_CHECKS_MS) {
        settleTimers.push(
          window.setTimeout(() => {
            const again = markNow();
            if (again && !inView(again)) again.scrollIntoView({ block: "center" });
          }, delay),
        );
      }
    };
    frame = requestAnimationFrame(find);
    pane?.addEventListener("wheel", stopSettling, { passive: true });
    pane?.addEventListener("touchstart", stopSettling, { passive: true });
    pane?.addEventListener("keydown", stopSettling);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(pulseTimer);
      stopSettling();
      pane?.removeEventListener("wheel", stopSettling);
      pane?.removeEventListener("touchstart", stopSettling);
      pane?.removeEventListener("keydown", stopSettling);
    };
  }, [focusId, focusRequest, numPages]);

  useEffect(() => {
    if (reloadNonce === 0) return;
    const pane = pagePaneRef.current;
    if (!pane) return;
    const root = pane;
    function restore() {
      const page = root.querySelector(`[data-page-number="${currentPage}"]`);
      if (!page) return false;
      page.scrollIntoView({ block: "start" });
      return true;
    }
    if (restore()) return;
    const observer = new MutationObserver(() => {
      if (restore()) observer.disconnect();
    });
    observer.observe(pane, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [reloadNonce, currentPage]);

  useEffect(() => {
    const el = pagePaneRef.current;
    if (!el) return;

    function measure(width: number) {
      const next = Math.floor(width);
      if (next > 0) setPaneWidth(next);
    }

    measure(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) measure(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const refreshHighlight = useCallback(() => {
    const content = contentRef.current;
    if (captureModeRef.current) {
      setHighlightRects([]);
      return;
    }
    const selection = window.getSelection();
    if (!content || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setHighlightRects([]);
      return;
    }
    const anchor = selection.anchorNode;
    if (!anchor || !content.contains(anchor)) {
      setHighlightRects([]);
      return;
    }
    setHighlightRects(mergeSelectionRects(selection.getRangeAt(0), content));
  }, []);

  useEffect(() => {
    document.addEventListener("selectionchange", refreshHighlight);
    return () => document.removeEventListener("selectionchange", refreshHighlight);
  }, [refreshHighlight]);

  useEffect(() => {
    setHighlightRects([]);
    setMenu(null);
  }, [scale, paneWidth]);

  useEffect(() => {
    if (!menu) return;
    const pane = pagePaneRef.current;
    function hide() {
      setMenu(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }
    pane?.addEventListener("scroll", hide, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      pane?.removeEventListener("scroll", hide);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!showHighlights) setSelectedHighlightId(null);
  }, [showHighlights]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedHighlightId(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!captureMode) {
      setCropStart(null);
      setCropCurrent(null);
      cropStartRef.current = null;
      return;
    }

    function onMove(event: MouseEvent) {
      if (!cropStartRef.current || !contentRef.current) return;
      setCropCurrent(pointIn(contentRef.current, event));
    }

    async function onUp(event: MouseEvent) {
      const content = contentRef.current;
      const start = cropStartRef.current;
      cropStartRef.current = null;
      setCropStart(null);
      setCropCurrent(null);
      setCaptureMode(false);
      if (!content || !start) return;
      const file = await captureRegion(content, boxFromPoints(start, pointIn(content, event)));
      if (file) onRegionCapturedRef.current(file);
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [captureMode]);

  useEffect(() => {
    const pane = pagePaneRef.current;
    if (!pane || numPages === 0) return;

    function syncPage() {
      if (!pane || editingPageRef.current) return;
      const paneRect = pane.getBoundingClientRect();
      const pages = [...pane.querySelectorAll(".react-pdf__Page")] as HTMLElement[];
      let next = 1;
      let best = 0;
      for (const page of pages) {
        const rect = page.getBoundingClientRect();
        const visible = Math.max(
          0,
          Math.min(rect.bottom, paneRect.bottom) - Math.max(rect.top, paneRect.top),
        );
        if (visible > best) {
          best = visible;
          next = Number(page.dataset.pageNumber) || next;
        }
      }
      if (best <= 0) return;
      setCurrentPage(next);
      setPageDraft(String(next));
    }

    syncPage();
    pane.addEventListener("scroll", syncPage, { passive: true });
    const observer = new ResizeObserver(syncPage);
    observer.observe(pane);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => {
      pane.removeEventListener("scroll", syncPage);
      observer.disconnect();
    };
  }, [numPages, scale, paneWidth, textReady]);

  useEffect(() => {
    setTextReady(0);
  }, [scale, paneWidth, reloadNonce, fileUrl]);

  useEffect(() => {
    const pdf = pdfRef.current;
    const query = findQuery.trim();
    if (!findOpen || !query || !pdf) {
      searchGenRef.current += 1;
      setHits([]);
      setFindBusy(false);
      return;
    }
    const generation = ++searchGenRef.current;
    setFindBusy(true);
    void findQueryHits(pdf, query, findCaseSensitive).then((pdfHits) => {
      if (generation !== searchGenRef.current) return;
      setHits(pdfHits);
      setFindIndex((index) => (pdfHits.length === 0 ? 0 : Math.min(index, pdfHits.length - 1)));
      setFindBusy(false);
    });
  }, [findOpen, findQuery, findCaseSensitive, numPages]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    if (!findOpen || !findQuery.trim()) {
      clearCssSearchHighlights();
      clearTextLayerHighlights(root);
      findRangesRef.current = [];
      return;
    }
    if (supportsCssHighlights()) {
      const ranges = findQueryRanges(root, findQuery, findCaseSensitive);
      findRangesRef.current = ranges;
      if (ranges.length > 0) {
        setHits((current) => {
          if (current.length === ranges.length) return current;
          return Array.from({ length: ranges.length }, (_, i) => current[i] ?? { pageNumber: 1, boxes: [] });
        });
        setFindIndex((index) => Math.min(index, ranges.length - 1));
      }
      return;
    }
    const count = applyTextLayerHighlights(root, findQuery, findCaseSensitive);
    if (count > 0) {
      setHits((current) => {
        if (current.length === count) return current;
        return Array.from({ length: count }, (_, i) => current[i] ?? { pageNumber: 1, boxes: [] });
      });
      setFindIndex((index) => Math.min(index, count - 1));
    }
  }, [findOpen, findQuery, findCaseSensitive, textReady, scale, paneWidth]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root || !findOpen) return;
    if (supportsCssHighlights()) {
      applyCssSearchHighlights(findRangesRef.current, findIndex);
      return;
    }
    setActiveTextLayerHighlight(root, findIndex);
  }, [findIndex, findOpen, hits, textReady, scale, paneWidth, findQuery, findCaseSensitive]);

  useEffect(() => {
    if (!findOpen) return;
    const pane = pagePaneRef.current;
    if (!pane) return;
    const range = findRangesRef.current[findIndex];
    const mark = contentRef.current?.querySelector(`[data-search-hit="${findIndex}"]`);
    const rect =
      range && !range.collapsed ? range.getBoundingClientRect() : mark instanceof HTMLElement ? mark.getBoundingClientRect() : null;
    if (!rect || (rect.width < 1 && rect.height < 1)) return;
    const paneRect = pane.getBoundingClientRect();
    pane.scrollTo({
      left: Math.max(0, pane.scrollLeft + rect.left - paneRect.left - paneRect.width / 2 + rect.width / 2),
      top: Math.max(0, pane.scrollTop + rect.top - paneRect.top - paneRect.height / 2 + rect.height / 2),
    });
  }, [findIndex, hits, findOpen, scale, paneWidth, textReady]);

  useEffect(() => {
    function onFullscreen() {
      setFullscreen(document.fullscreenElement === viewerRef.current);
    }
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const root = viewerRef.current;
      if (!root) return;
      const target = event.target as Node | null;
      const inViewer = root.contains(document.activeElement) || (target ? root.contains(target) : false);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f" && inViewer) {
        event.preventDefault();
        setFindOpen(true);
      }
      if (event.key === "Escape" && findOpen && inViewer) {
        setFindOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [findOpen]);

  function goToPage(raw: string | number) {
    const next = Math.min(numPages, Math.max(1, Number.parseInt(String(raw), 10) || 1));
    setCurrentPage(next);
    setPageDraft(String(next));
    const page = contentRef.current?.querySelector(`[data-page-number="${next}"]`);
    page?.scrollIntoView({ block: "start" });
  }

  function commitPage() {
    editingPageRef.current = false;
    goToPage(pageDraft);
  }

  function dismissSelection() {
    window.getSelection()?.removeAllRanges();
    setHighlightRects([]);
    setMenu(null);
  }

  function applyHighlightFromSelection() {
    const selection = window.getSelection();
    const content = contentRef.current;
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed || !content) return false;
    const range = selection.getRangeAt(0);
    const page = pageElementForRange(range);
    if (!page || !content.contains(page)) return false;
    const boxes = boxesToPct(mergeSelectionRects(range, page), page);
    if (boxes.length === 0) return false;
    const pageNumber = Number(page.dataset.pageNumber) || 1;
    const text = selection.toString().split(/\s+/).join(" ").trim().slice(0, HIGHLIGHT_TEXT_LIMIT);
    setSavedHighlights((prev) => {
      const overlapping = prev.filter(
        (item) => item.pageNumber === pageNumber && pctBoxSetsOverlap(item.boxes, boxes),
      );
      if (
        overlapping.length === 1 &&
        overlapping[0].color === highlightColor &&
        overlapping[0].thickness === highlightThickness
      ) {
        return prev;
      }
      const drop = new Set(overlapping.map((item) => item.id));
      return [
        ...prev.filter((item) => !drop.has(item.id)),
        {
          id: crypto.randomUUID(),
          pageNumber,
          boxes,
          color: highlightColor,
          thickness: highlightThickness,
          text: text || null,
        },
      ];
    });
    setSelectedHighlightId(null);
    dismissSelection();
    setHighlightMenuOpen(false);
    return true;
  }

  function selectHighlightAtEvent(event: MouseEvent) {
    if (!showHighlights) {
      setSelectedHighlightId(null);
      return;
    }
    const target = event.target;
    const page =
      target instanceof Element ? (target.closest(".react-pdf__Page") as HTMLElement | null) : null;
    if (!page) {
      setSelectedHighlightId(null);
      return;
    }
    const origin = page.getBoundingClientRect();
    const x = (event.clientX - origin.left) / (origin.width || 1);
    const y = (event.clientY - origin.top) / (origin.height || 1);
    const pageNumber = Number(page.dataset.pageNumber) || 1;
    const hit = [...savedHighlights].reverse().find(
      (item) => item.pageNumber === pageNumber && item.boxes.some((box) => pointInPctBox(x, y, box)),
    );
    setSelectedHighlightId(hit?.id ?? null);
  }

  function handleMouseUp(event: React.MouseEvent<HTMLDivElement>) {
    if (captureModeRef.current) return;
    if (event.target instanceof Element && event.target.closest("[aria-label='Delete highlight']")) return;
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    const isClick = Boolean(down && Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6);
    const selection = window.getSelection();
    const hasText = Boolean(selection && !selection.isCollapsed && selection.toString().trim());
    if (highlightModeRef.current) {
      if (hasText && !isClick) applyHighlightFromSelection();
      else selectHighlightAtEvent(event.nativeEvent);
      return;
    }
    if (!askEnabled && !notesFromSelection) {
      if (isClick || !hasText) selectHighlightAtEvent(event.nativeEvent);
      return;
    }
    if (!hasText || isClick || !selection || selection.rangeCount === 0) {
      selectHighlightAtEvent(event.nativeEvent);
      setMenu(null);
      return;
    }
    const content = contentRef.current;
    const text = selection.toString().trim();
    if (!content) {
      setMenu(null);
      return;
    }
    const anchor = selection.anchorNode;
    if (!anchor || !content.contains(anchor)) {
      setMenu(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const position = menuPositionForRange(range);
    refreshHighlight();
    if (!position) {
      setMenu(null);
      return;
    }
    const pageEl = pageElementForRange(range);
    const page = pageEl ? Number(pageEl.dataset.pageNumber) || currentPage : currentPage;
    setSelectedHighlightId(null);
    setMenu({ text, page, ...position });
  }

  function handleCropMouseDown(event: React.MouseEvent<HTMLDivElement>) {
    if (!captureMode || !contentRef.current) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    setHighlightRects([]);
    setMenu(null);
    const point = pointIn(contentRef.current, event.nativeEvent);
    cropStartRef.current = point;
    setCropStart(point);
    setCropCurrent(point);
  }

  async function downloadPdf(kind: "original" | "highlighted") {
    const response = await fetch(fileUrl);
    const blob = await response.blob();
    let file = blob;
    let name = downloadName(fileName);
    if (kind === "highlighted" && savedHighlights.length > 0) {
      const { stampHighlightsOnPdf } = await import("@/components/viewer/pdfHighlightExport");
      const stamped = await stampHighlightsOnPdf(await blob.arrayBuffer(), savedHighlights);
      const bytes = new Uint8Array(stamped.byteLength);
      bytes.set(stamped);
      file = new Blob([bytes], { type: "application/pdf" });
      name = highlightedDownloadName(fileName);
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function printPdf() {
    const response = await fetch(fileUrl);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    frame.src = url;
    document.body.appendChild(frame);
    frame.addEventListener("load", () => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      window.setTimeout(() => {
        frame.remove();
        URL.revokeObjectURL(url);
      }, 1500);
    });
  }

  async function toggleFullscreen() {
    const root = viewerRef.current;
    if (!root) return;
    if (document.fullscreenElement === root) await document.exitFullscreen();
    else await root.requestFullscreen();
  }

  const pageWidth = paneWidth > 0 ? Math.floor(paneWidth * scale) : 0;
  const cropBox = cropStart && cropCurrent ? boxFromPoints(cropStart, cropCurrent) : null;

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }

  return (
    <div
      ref={viewerRef}
      data-viewer-root
      tabIndex={-1}
      className={`flex h-full min-h-0 min-w-0 flex-col outline-none ${fullscreen ? "bg-card p-3" : ""}`}
    >
      <ViewerToolbar
        numPages={numPages}
        currentPage={currentPage}
        pageDraft={pageDraft}
        onPageDraft={(value) => {
          editingPageRef.current = true;
          setPageDraft(value);
        }}
        onCommitPage={commitPage}
        onPrevPage={() => goToPage(currentPage - 1)}
        onNextPage={() => goToPage(currentPage + 1)}
        scale={scale}
        minScale={MIN_SCALE}
        maxScale={MAX_SCALE}
        onZoomOut={() => setScale((s) => Math.max(MIN_SCALE, +(s - SCALE_STEP).toFixed(2)))}
        onZoomIn={() => setScale((s) => Math.min(MAX_SCALE, +(s + SCALE_STEP).toFixed(2)))}
        onReload={() => {
          setScale(DEFAULT_SCALE);
          setReloadNonce((n) => n + 1);
          setFindOpen(false);
          closeHighlight();
          setCaptureMode(false);
          setMenu(null);
        }}
        findOpen={findOpen}
        findQuery={findQuery}
        findIndex={findIndex}
        findCount={hits.length}
        findBusy={findBusy}
        findCaseSensitive={findCaseSensitive}
        onToggleFind={() => {
          setFindOpen((open) => !open);
          closeHighlight();
          setCaptureMode(false);
          setMenu(null);
        }}
        onFindQuery={(value) => {
          setFindQuery(value);
          setFindIndex(0);
        }}
        onFindPrev={() => setFindIndex((index) => (hits.length === 0 ? 0 : (index - 1 + hits.length) % hits.length))}
        onFindNext={() => setFindIndex((index) => (hits.length === 0 ? 0 : (index + 1) % hits.length))}
        onFindCaseSensitive={() => setFindCaseSensitive((value) => !value)}
        onCloseFind={() => setFindOpen(false)}
        highlightMode={highlightMode}
        highlightMenuOpen={highlightMenuOpen}
        highlightColor={highlightColor}
        highlightThickness={highlightThickness}
        showHighlights={showHighlights}
        onToggleHighlight={() => {
          if (highlightMode) {
            if (!highlightMenuOpen) {
              setHighlightMenuOpen(true);
              return;
            }
            setHighlightMode(false);
            setHighlightMenuOpen(false);
            return;
          }
          setFindOpen(false);
          setCaptureMode(false);
          dismissSelection();
          setHighlightMode(true);
          setHighlightMenuOpen(true);
        }}
        onCloseHighlight={closeHighlight}
        onHighlightColor={setHighlightColor}
        onHighlightThickness={setHighlightThickness}
        onShowHighlights={setShowHighlights}
        captureMode={captureMode}
        askEnabled={askEnabled}
        onToggleCapture={() => {
          setFindOpen(false);
          closeHighlight();
          setMenu(null);
          setCaptureMode((on) => !on);
        }}
        fullscreen={fullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
        onDownloadOriginal={() => void downloadPdf("original")}
        onDownloadHighlighted={() => void downloadPdf("highlighted")}
        hasHighlights={savedHighlights.length > 0}
        onPrint={() => void printPdf()}
      />

      {highlightsUnavailable && (
        <div
          role="status"
          className="mb-2 flex shrink-0 items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            Your saved highlights couldn&apos;t be loaded, so new highlights aren&apos;t being saved yet.
          </span>
          <button
            type="button"
            onClick={() => {
              setHighlightsUnavailableFor(null);
              setHighlightsLoadAttempt((n) => n + 1);
            }}
            className="shrink-0 rounded-md bg-primary/15 px-2 py-0.5 text-xs font-medium text-foreground hover:bg-primary/25"
          >
            Try again
          </button>
        </div>
      )}

      <div
        ref={pagePaneRef}
        data-page-pane
        className={`min-h-0 min-w-0 flex-1 overflow-auto ${
          captureMode ? "cursor-crosshair" : highlightMode ? "pdf-highlighter-mode" : ""
        }`}
        style={
          highlightMode && !captureMode
            ? ({ "--pdf-highlighter-cursor": highlighterCursorValue(highlightColor) } as CSSProperties)
            : undefined
        }
        onMouseDown={(event) => {
          pointerDownRef.current = { x: event.clientX, y: event.clientY };
          if (highlightModeRef.current) setHighlightMenuOpen(false);
        }}
        onMouseUp={handleMouseUp}
      >
        <div
          ref={contentRef}
          className={`relative ${captureMode ? "select-none" : ""}`}
          style={{ minWidth: pageWidth > 0 ? Math.max(pageWidth, paneWidth) : undefined }}
          onMouseDown={handleCropMouseDown}
        >
          <div className="pointer-events-none absolute inset-0 z-[1]">
            {highlightRects.map((rect, index) => {
              const marker = highlightMode;
              const grow = marker ? (highlightThickness - 2) * 0.12 * rect.height : 0;
              return (
                <div
                  key={`${rect.left}-${rect.top}-${index}`}
                  data-selection-preview={marker ? "marker" : "text"}
                  className={`absolute ${marker ? "pdf-marker-preview" : "pdf-highlight-bar"}`}
                  style={{
                    top: rect.top - grow / 2,
                    left: rect.left,
                    width: rect.width,
                    height: rect.height + grow,
                    ...(marker ? { backgroundColor: colorCss(highlightColor) } : undefined),
                  }}
                />
              );
            })}
          </div>
          <div className="pointer-events-none absolute inset-0 z-20">
            {cropBox && cropBox.width > 0 && cropBox.height > 0 && (
              <div
                className="absolute border border-dashed border-primary bg-primary/10"
                style={{
                  top: cropBox.top,
                  left: cropBox.left,
                  width: cropBox.width,
                  height: cropBox.height,
                }}
              />
            )}
          </div>
          <Document
            key={`${fileUrl}-${reloadNonce}`}
            file={fileUrl}
            options={documentOptions}
            onLoadSuccess={onDocumentLoadSuccess}
            onLoadError={onDocumentLoadError}
            loading={DOCUMENT_LOADING}
            className="flex min-w-full flex-col items-center gap-4"
          >
            {pageWidth > 0 &&
              Array.from({ length: numPages }, (_, i) => {
                const pageNumber = i + 1;
                return (
                  <Page
                    key={pageNumber}
                    pageNumber={pageNumber}
                    width={pageWidth}
                    className="shrink-0"
                    renderAnnotationLayer
                    renderTextLayer
                    onRenderTextLayerSuccess={onTextLayerReady}
                  >
                    {showHighlights &&
                      savedHighlights
                        .filter((item) => item.pageNumber === pageNumber)
                        .map((item) => {
                          const selected = item.id === selectedHighlightId;
                          const growFactor = (item.thickness - 2) * 0.12;
                          return (
                            <Fragment key={item.id}>
                              {item.boxes.map((box, index) => {
                                const grow = growFactor * box.height;
                                return (
                                  <div
                                    key={`${item.id}-${index}`}
                                    data-highlight-id={item.id}
                                    className={`pointer-events-none absolute z-[1] ${
                                      selected ? "outline outline-1 outline-offset-[-1px] outline-foreground/80" : ""
                                    } ${item.id === pulsingHighlightId ? "pdf-highlight-pulse" : ""}`}
                                    style={{
                                      top: `${(box.top - grow / 2) * 100}%`,
                                      left: `${box.left * 100}%`,
                                      width: `${box.width * 100}%`,
                                      height: `${(box.height + grow) * 100}%`,
                                      background: colorCss(item.color),
                                    }}
                                  />
                                );
                              })}
                              {selected && (
                                <button
                                  type="button"
                                  aria-label="Delete highlight"
                                  className="absolute z-20 flex h-7 w-7 items-center justify-center rounded-full border border-red-400/70 bg-white text-red-600 shadow-sm hover:border-red-600 hover:bg-red-600 hover:text-white"
                                  style={deleteButtonAnchor(item.boxes)}
                                  onPointerDown={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setSavedHighlights((prev) => prev.filter((highlight) => highlight.id !== item.id));
                                    setSelectedHighlightId(null);
                                  }}
                                  onMouseDown={(event) => event.stopPropagation()}
                                  onMouseUp={(event) => event.stopPropagation()}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </Fragment>
                          );
                        })}
                  </Page>
                );
              })}
          </Document>
        </div>
      </div>
      {menu && (askEnabled || notesFromSelection) && !highlightMode && (
        <SelectionMenu
          top={menu.top}
          left={menu.left}
          onAddToChat={
            askEnabled
              ? () => {
                  onTextSelected(menu.text);
                  dismissSelection();
                }
              : undefined
          }
          onAddToNotes={() => {
            onAddToNotes(menu.text, menu.page);
            dismissSelection();
          }}
        />
      )}
    </div>
  );
}
