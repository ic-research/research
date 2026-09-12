"use client";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { Crop, Minus, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";

import { SelectionMenu, menuPositionForRange } from "@/components/viewer/SelectionMenu";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.15;
const DEFAULT_SCALE = 1;
const MIN_CROP_PX = 8;

type Box = { top: number; left: number; width: number; height: number };
type Point = { x: number; y: number };

function pointIn(el: HTMLElement, event: MouseEvent): Point {
  const origin = el.getBoundingClientRect();
  return { x: event.clientX - origin.left, y: event.clientY - origin.top };
}

/** Merge per-glyph client rects into one highlighter bar per line. */
function mergeSelectionRects(range: Range, relativeTo: HTMLElement): Box[] {
  const origin = relativeTo.getBoundingClientRect();
  const boxes = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => ({
      top: rect.top - origin.top,
      left: rect.left - origin.left,
      width: rect.width,
      height: rect.height,
    }))
    .sort((a, b) => a.top - b.top || a.left - b.left);

  const lines: Box[][] = [];
  for (const box of boxes) {
    const mid = box.top + box.height / 2;
    const line = lines.find((group) => {
      const top = Math.min(...group.map((item) => item.top));
      const bottom = Math.max(...group.map((item) => item.top + item.height));
      const lineMid = (top + bottom) / 2;
      return Math.abs(mid - lineMid) < Math.min(box.height, bottom - top) * 0.55;
    });
    if (line) line.push(box);
    else lines.push([box]);
  }

  const merged = lines
    .map((group) => {
      const left = Math.min(...group.map((box) => box.left));
      const top = Math.min(...group.map((box) => box.top));
      const right = Math.max(...group.map((box) => box.left + box.width));
      const bottom = Math.max(...group.map((box) => box.top + box.height));
      return { left, top, width: right - left, height: bottom - top };
    })
    .sort((a, b) => a.top - b.top);

  for (let i = 1; i < merged.length; i++) {
    const prevBottom = merged[i - 1].top + merged[i - 1].height;
    if (merged[i].top < prevBottom + 1) {
      const nextBottom = merged[i].top + merged[i].height;
      merged[i].top = prevBottom + 1;
      merged[i].height = Math.max(0, nextBottom - merged[i].top);
    }
  }

  return merged.filter((box) => box.width >= 1 && box.height >= 2);
}

function boxFromPoints(a: Point, b: Point): Box {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function captureRegion(content: HTMLElement, region: Box): Promise<File | null> {
  if (region.width < MIN_CROP_PX || region.height < MIN_CROP_PX) {
    return Promise.resolve(null);
  }

  const canvases = [...content.querySelectorAll(".react-pdf__Page canvas")] as HTMLCanvasElement[];
  if (canvases.length === 0) return Promise.resolve(null);

  const origin = content.getBoundingClientRect();
  const dest = document.createElement("canvas");
  dest.width = Math.max(1, Math.round(region.width));
  dest.height = Math.max(1, Math.round(region.height));
  const ctx = dest.getContext("2d");
  if (!ctx) return Promise.resolve(null);

  let drew = false;
  for (const canvas of canvases) {
    const canvasRect = canvas.getBoundingClientRect();
    const canvasLeft = canvasRect.left - origin.left;
    const canvasTop = canvasRect.top - origin.top;
    const left = Math.max(region.left, canvasLeft);
    const top = Math.max(region.top, canvasTop);
    const right = Math.min(region.left + region.width, canvasLeft + canvasRect.width);
    const bottom = Math.min(region.top + region.height, canvasTop + canvasRect.height);
    if (right <= left || bottom <= top) continue;

    const scaleX = canvas.width / canvasRect.width;
    const scaleY = canvas.height / canvasRect.height;
    ctx.drawImage(
      canvas,
      (left - canvasLeft) * scaleX,
      (top - canvasTop) * scaleY,
      (right - left) * scaleX,
      (bottom - top) * scaleY,
      left - region.left,
      top - region.top,
      right - left,
      bottom - top,
    );
    drew = true;
  }

  if (!drew) return Promise.resolve(null);

  return new Promise((resolve) => {
    dest.toBlob((blob) => {
      if (!blob) {
        resolve(null);
        return;
      }
      resolve(new File([blob], "paper-excerpt.png", { type: "image/png" }));
    }, "image/png");
  });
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
  fileUrl,
  onTextSelected,
  onAddToNotes,
  onRegionCaptured,
  askEnabled = true,
}: {
  fileUrl: string;
  onTextSelected: (text: string) => void;
  onAddToNotes: (text: string) => void;
  onRegionCaptured: (file: File) => void;
  askEnabled?: boolean;
}) {
  const [numPages, setNumPages] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(DEFAULT_SCALE);
  const [paneWidth, setPaneWidth] = useState(0);
  const [highlightRects, setHighlightRects] = useState<Box[]>([]);
  const [captureMode, setCaptureMode] = useState(false);
  const [cropStart, setCropStart] = useState<Point | null>(null);
  const [cropCurrent, setCropCurrent] = useState<Point | null>(null);
  const [menu, setMenu] = useState<{ text: string; top: number; left: number } | null>(null);
  const pagePaneRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const captureModeRef = useRef(false);
  const cropStartRef = useRef<Point | null>(null);
  const onRegionCapturedRef = useRef(onRegionCaptured);
  captureModeRef.current = captureMode;
  onRegionCapturedRef.current = onRegionCaptured;

  useEffect(() => {
    if (!askEnabled) {
      setCaptureMode(false);
      setMenu(null);
    }
  }, [askEnabled]);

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

  function dismissSelection() {
    window.getSelection()?.removeAllRanges();
    setHighlightRects([]);
    setMenu(null);
  }

  function handleMouseUp() {
    if (captureModeRef.current || !askEnabled) return;
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    const content = contentRef.current;
    if (!text || !selection || selection.rangeCount === 0 || !content) {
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
    setMenu({ text, ...position });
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

  const pageWidth = paneWidth > 0 ? Math.floor(paneWidth * scale) : 0;
  const cropBox = cropStart && cropCurrent ? boxFromPoints(cropStart, cropCurrent) : null;

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="mb-2 flex shrink-0 items-center justify-center gap-1 rounded-md border border-border bg-card/95 px-2 py-1">
        <button
          type="button"
          onClick={() => setScale((s) => Math.max(MIN_SCALE, +(s - SCALE_STEP).toFixed(2)))}
          disabled={scale <= MIN_SCALE}
          aria-label="Zoom out"
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setScale((s) => Math.min(MAX_SCALE, +(s + SCALE_STEP).toFixed(2)))}
          disabled={scale >= MAX_SCALE}
          aria-label="Zoom in"
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setScale(DEFAULT_SCALE)}
          aria-label="Reset zoom"
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        {askEnabled && (
          <>
            <span className="mx-1 h-4 w-px bg-border" />
            <button
              type="button"
              onClick={() => {
                setMenu(null);
                setCaptureMode((on) => !on);
              }}
              aria-label="Capture region"
              aria-pressed={captureMode}
              title="Capture a region of the paper"
              className={`flex h-7 w-7 items-center justify-center rounded-md hover:bg-accent hover:text-foreground ${
                captureMode ? "bg-primary/15 text-primary" : "text-muted-foreground"
              }`}
            >
              <Crop className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>

      <div
        ref={pagePaneRef}
        className={`min-h-0 min-w-0 flex-1 overflow-auto ${captureMode ? "cursor-crosshair" : ""}`}
        onMouseUp={handleMouseUp}
      >
        <div
          ref={contentRef}
          className={`relative ${captureMode ? "select-none" : ""}`}
          onMouseDown={handleCropMouseDown}
        >
          <div className="pointer-events-none absolute inset-0 z-[1]">
            {highlightRects.map((rect, index) => (
              <div
                key={`${rect.left}-${rect.top}-${index}`}
                className="pdf-highlight-bar absolute"
                style={{
                  top: rect.top,
                  left: rect.left,
                  width: rect.width,
                  height: rect.height,
                }}
              />
            ))}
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
            file={fileUrl}
            onLoadSuccess={({ numPages: n }) => setNumPages(n)}
            onLoadError={() => setError("Could not load this document in the viewer.")}
            loading={<p className="text-sm text-muted-foreground">Loading document...</p>}
            className="flex min-w-full flex-col gap-4"
          >
            {pageWidth > 0 &&
              Array.from({ length: numPages }, (_, i) => (
                <Page
                  key={i}
                  pageNumber={i + 1}
                  width={pageWidth}
                  renderAnnotationLayer
                  renderTextLayer
                />
              ))}
          </Document>
        </div>
      </div>
      {menu && askEnabled && (
        <SelectionMenu
          top={menu.top}
          left={menu.left}
          onAddToChat={() => {
            onTextSelected(menu.text);
            dismissSelection();
          }}
          onAddToNotes={() => {
            onAddToNotes(menu.text);
            dismissSelection();
          }}
        />
      )}
    </div>
  );
}
