"use client";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { Minus, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.15;
const DEFAULT_SCALE = 1.1;

/**
 * Renders a PDF with pdf.js's real text layer (not just a canvas image), so
 * the browser's native selection works out of the box (FR-003, FR-004; see
 * platform research.md §5 — no custom selection engine needed).
 */
export function PdfViewer({
  fileUrl,
  onTextSelected,
}: {
  fileUrl: string;
  onTextSelected: (text: string) => void;
}) {
  const [numPages, setNumPages] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(DEFAULT_SCALE);

  function handleMouseUp() {
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (text) {
      onTextSelected(text);
    }
  }

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }

  return (
    <div>
      <div className="sticky top-0 z-10 mb-3 flex items-center justify-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1 backdrop-blur">
        <button
          type="button"
          onClick={() => setScale((s) => Math.max(MIN_SCALE, +(s - SCALE_STEP).toFixed(2)))}
          disabled={scale <= MIN_SCALE}
          aria-label="Zoom out"
          className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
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
          className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setScale(DEFAULT_SCALE)}
          aria-label="Reset zoom"
          className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      <div onMouseUp={handleMouseUp} className="flex flex-col items-center gap-4">
        <Document
          file={fileUrl}
          onLoadSuccess={({ numPages: n }) => setNumPages(n)}
          onLoadError={() => setError("Could not load this document in the viewer.")}
          loading={<p className="text-sm text-muted-foreground">Loading document...</p>}
        >
          {Array.from({ length: numPages }, (_, i) => (
            <Page key={i} pageNumber={i + 1} scale={scale} renderAnnotationLayer renderTextLayer />
          ))}
        </Document>
      </div>
    </div>
  );
}
