export type Box = { top: number; left: number; width: number; height: number };
export type Point = { x: number; y: number };
export type PctBox = { top: number; left: number; width: number; height: number };

export const MIN_CROP_PX = 8;

export function pointIn(el: HTMLElement, event: MouseEvent): Point {
  const origin = el.getBoundingClientRect();
  return { x: event.clientX - origin.left, y: event.clientY - origin.top };
}

/** Merge per-glyph client rects into one highlighter bar per line. */
export function mergeSelectionRects(range: Range, relativeTo: HTMLElement): Box[] {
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

export function boxesToPct(boxes: Box[], page: HTMLElement): PctBox[] {
  const origin = page.getBoundingClientRect();
  const width = origin.width || page.clientWidth || 1;
  const height = origin.height || page.clientHeight || 1;
  return boxes.map((box) => ({
    top: box.top / height,
    left: box.left / width,
    width: box.width / width,
    height: box.height / height,
  }));
}

export function pctBoxArea(box: PctBox): number {
  return Math.max(0, box.width) * Math.max(0, box.height);
}

export function pctBoxIntersectionArea(a: PctBox, b: PctBox): number {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

/** True when two highlighter sets cover substantially the same ink. */
export function pctBoxSetsOverlap(a: PctBox[], b: PctBox[], minRatio = 0.6): boolean {
  const areaA = a.reduce((sum, box) => sum + pctBoxArea(box), 0);
  const areaB = b.reduce((sum, box) => sum + pctBoxArea(box), 0);
  if (areaA <= 0 || areaB <= 0) return false;
  let inter = 0;
  for (const boxA of a) {
    for (const boxB of b) inter += pctBoxIntersectionArea(boxA, boxB);
  }
  return inter / Math.min(areaA, areaB) >= minRatio;
}

export function pointInPctBox(x: number, y: number, box: PctBox, pad = 0.006): boolean {
  return (
    x >= box.left - pad &&
    x <= box.left + box.width + pad &&
    y >= box.top - pad &&
    y <= box.top + box.height + pad
  );
}

export function deleteButtonAnchor(boxes: PctBox[]): { top: string; left: string; transform: string } {
  const left = Math.min(...boxes.map((box) => box.left));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  const top = Math.min(...boxes.map((box) => box.top));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  const placeRight = right <= 0.92;
  const placeAbove = top >= 0.05;
  if (placeRight && placeAbove) {
    return { top: `${top * 100}%`, left: `${right * 100}%`, transform: "translate(6px, -100%)" };
  }
  if (!placeRight && placeAbove) {
    return { top: `${top * 100}%`, left: `${left * 100}%`, transform: "translate(calc(-100% - 6px), -100%)" };
  }
  if (placeRight) {
    return { top: `${bottom * 100}%`, left: `${right * 100}%`, transform: "translate(6px, 6px)" };
  }
  return { top: `${bottom * 100}%`, left: `${left * 100}%`, transform: "translate(calc(-100% - 6px), 6px)" };
}

export function boxFromPoints(a: Point, b: Point): Box {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export function pageElementForRange(range: Range): HTMLElement | null {
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  return (
    (el?.closest(".react-pdf__Page") as HTMLElement | null) ??
    (el?.closest("[data-page-number]") as HTMLElement | null)
  );
}

export function captureRegion(content: HTMLElement, region: Box): Promise<File | null> {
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
