"use client";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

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

  function handleMouseUp() {
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (text) {
      onTextSelected(text);
    }
  }

  if (error) {
    return <p className="text-sm text-red-600">{error}</p>;
  }

  return (
    <div onMouseUp={handleMouseUp} className="flex flex-col items-center gap-4">
      <Document
        file={fileUrl}
        onLoadSuccess={({ numPages: n }) => setNumPages(n)}
        onLoadError={() => setError("Could not load this document in the viewer.")}
        loading={<p className="text-sm text-gray-500">Loading document...</p>}
      >
        {Array.from({ length: numPages }, (_, i) => (
          <Page key={i} pageNumber={i + 1} renderAnnotationLayer renderTextLayer />
        ))}
      </Document>
    </div>
  );
}
