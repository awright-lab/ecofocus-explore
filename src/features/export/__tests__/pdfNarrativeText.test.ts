import { expect, it } from "vitest";
import { createPdfNarrativeFonts } from "../pdfNarrativeFonts";
import { measurePdfNarrative } from "../pdfNarrativeText";

it("indexes the exact visible lines and omits clipped or out-of-box text", () => {
  const ctx = { measureText: () => ({ width: 80, actualBoundingBoxLeft: 0,
    actualBoundingBoxRight: 81, actualBoundingBoxAscent: 15, actualBoundingBoxDescent: 4 }) } as unknown as CanvasRenderingContext2D;
  const first = { text: " Insight    &  Café 🧭 ", x: 100, baseline: 30, fontSize: 18,
    fontFamily: "sans-serif", fontWeight: 700, anchor: "middle" as const };
  const runs = measurePdfNarrative([first, { ...first, text: "Off-edge", x: 10 },
    { ...first, text: "Out of its box", baseline: 42 },
    { ...first, text: "مخفي" }], { x: 50, y: 8, width: 120, height: 35 }, ctx);
  expect(runs).toEqual([{ text: "Insight & Café 🧭", x: 60, baseline: 30, size: 18, width: 80 }]);
});

it("writes no resources for absent text; maps accented and non-BMP glyphs for visible text", () => {
  let n = 40;
  const fonts = createPdfNarrativeFonts(() => ++n);
  expect(fonts.overlay([], 1, 1, 500)).toEqual({ operators: "", resources: "" });
  expect(n).toBe(40);
  const layer = fonts.overlay([{ text: "Café 🧭", x: 10, baseline: 20, size: 14, width: 40 }], 0.75, 0.75, 500);
  expect(layer.resources).toContain("/Narrative42 42 0 R");
  expect(layer.operators).toContain("3 Tr");
  expect(layer.operators).toContain("7.50000 485.00000 Tm");
  const objects = new Map<number, string>();
  fonts.writeObjects((id, value) => objects.set(id, value), (id, bytes) => objects.set(id, new TextDecoder().decode(bytes)));
  expect(objects.get(43)).toContain("<04> <00E9>");
  expect(objects.get(43)).toContain("<06> <D83EDDED>");
});
