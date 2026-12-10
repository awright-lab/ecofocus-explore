import { canvasHeight, canvasWidth } from "../builder/builderConstants";

export interface PdfNarrativeLine {
  text: string;
  x: number;
  baseline: number;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  anchor: "start" | "middle" | "end";
}

export interface PdfTextRun {
  text: string;
  x: number;
  baseline: number;
  width: number;
  size: number;
}

interface TextBox { x: number; y: number; width: number; height: number }

/** Reuse the lines passed to the visual renderer. Omit a line unless its measured
 * text is fully inside both the authored text box and the output slide. */
export function measurePdfNarrative(lines: PdfNarrativeLine[], layout: TextBox, ctx: CanvasRenderingContext2D): PdfTextRun[] {
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  return lines.flatMap(line => {
    const text = line.text.replace(/[\t\r\n ]+/g, " ").trim();
    if (!text || /[\u0000-\u001f\u007f-\u009f\u0590-\u08ff\u202a-\u202e\u2066-\u2069]/u.test(text) || ![line.x, line.baseline, line.fontSize, layout.x, layout.y, layout.width, layout.height].every(Number.isFinite)
      || line.fontSize < 1 || line.fontSize > 256) return [];
    ctx.font = "400 16px sans-serif";
    ctx.font = `${line.fontWeight} ${line.fontSize}px ${line.fontFamily}`;
    const m = ctx.measureText(text);
    const width = m.width;
    const x = line.x - (line.anchor === "middle" ? width / 2 : line.anchor === "end" ? width : 0);
    const left = Math.min(x, x - m.actualBoundingBoxLeft);
    const right = Math.max(x + width, x + m.actualBoundingBoxRight);
    const top = line.baseline - m.actualBoundingBoxAscent;
    const bottom = line.baseline + m.actualBoundingBoxDescent;
    if (!Number.isFinite(width) || width <= 0 || ![left, right, top, bottom].every(Number.isFinite)
      || left < Math.max(layout.x, 0) || top < Math.max(layout.y, 0)
      || right > Math.min(layout.x + layout.width, canvasWidth) || bottom > Math.min(layout.y + layout.height, canvasHeight)) return [];
    return [{ text, x, baseline: line.baseline, width, size: line.fontSize }];
  });
}
