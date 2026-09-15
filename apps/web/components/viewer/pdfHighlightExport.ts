import { PDFDocument, rgb } from "pdf-lib";

import type { HighlightColorId } from "@/components/viewer/ViewerToolbar";
import type { PctBox } from "@/components/viewer/pdfGeometry";

const COLOR_RGB: Record<HighlightColorId, { r: number; g: number; b: number; a: number }> = {
  teal: { r: 61 / 255, g: 139 / 255, b: 130 / 255, a: 0.42 },
  yellow: { r: 234 / 255, g: 179 / 255, b: 8 / 255, a: 0.5 },
  cyan: { r: 34 / 255, g: 211 / 255, b: 238 / 255, a: 0.42 },
  green: { r: 74 / 255, g: 222 / 255, b: 128 / 255, a: 0.45 },
  magenta: { r: 244 / 255, g: 114 / 255, b: 182 / 255, a: 0.42 },
  red: { r: 248 / 255, g: 113 / 255, b: 113 / 255, a: 0.45 },
};

export type StampHighlight = {
  pageNumber: number;
  boxes: PctBox[];
  color: HighlightColorId;
  thickness: number;
};

/** Draw viewer highlights onto a copy of the original PDF. Text stays selectable. */
export async function stampHighlightsOnPdf(bytes: ArrayBuffer, highlights: StampHighlight[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes);
  const pages = pdf.getPages();

  for (const highlight of highlights) {
    const page = pages[highlight.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const color = COLOR_RGB[highlight.color] ?? COLOR_RGB.teal;
    for (const box of highlight.boxes) {
      const grow = (highlight.thickness - 2) * 0.12 * box.height;
      const top = box.top - grow / 2;
      const boxHeight = box.height + grow;
      page.drawRectangle({
        x: box.left * width,
        y: height * (1 - top - boxHeight),
        width: box.width * width,
        height: boxHeight * height,
        color: rgb(color.r, color.g, color.b),
        opacity: color.a,
        borderWidth: 0,
      });
    }
  }

  return pdf.save();
}
