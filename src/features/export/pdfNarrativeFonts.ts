import { pdfHexString } from "./pdfMetadata";
import type { PdfTextRun } from "./pdfNarrativeText";

const utf8 = new TextEncoder();
const hex = (code: number) => code.toString(16).padStart(2, "0");

interface TextFont {
  id: number;
  mappingId: number;
  characters: string[];
}

/** Invisible Type 3 text over the existing raster, with explicit Unicode maps. */
export function createPdfNarrativeFonts(reserve: () => number) {
  const fonts: TextFont[] = [];
  const codes = new Map<string, { font: TextFont; byte: number }>();
  let glyphId: number | undefined;

  function codeFor(character: string) {
    const existing = codes.get(character);
    if (existing) return existing;
    glyphId ??= reserve();
    let font = fonts.at(-1);
    if (!font || font.characters.length === 255) {
      font = { id: reserve(), mappingId: reserve(), characters: [] };
      fonts.push(font);
    }
    font.characters.push(character);
    const code = { font, byte: font.characters.length };
    codes.set(character, code);
    return code;
  }

  function overlay(runs: PdfTextRun[], scaleX: number, scaleY: number, pageHeight: number) {
    const used = new Set<number>();
    let operators = "";
    for (const run of runs) {
      const characters = [...run.text];
      if (!characters.length) continue;
      const size = run.size * scaleY;
      const advance = run.width * scaleX / characters.length;
      const stretch = advance / (size * 0.6) * 100;
      let currentFont: TextFont | undefined, segment = "", start = 0;
      const number = (value: number) => value.toFixed(5);
      function flush() {
        if (!currentFont || !segment) return;
        used.add(currentFont.id);
        operators += `\nBT /Narrative${currentFont.id} ${number(size)} Tf 3 Tr ${number(stretch)} Tz 1 0 0 1 ${number(run.x * scaleX + start * advance)} ${number(pageHeight - run.baseline * scaleY)} Tm <${segment}> Tj ET`;
        start += segment.length / 2;
        segment = "";
      }
      for (const character of characters) {
        const code = codeFor(character);
        if (currentFont !== code.font) { flush(); currentFont = code.font; }
        segment += hex(code.byte);
      }
      flush();
    }
    return { operators, resources: used.size ? ` /Font << ${[...used].map(id => `/Narrative${id} ${id} 0 R`).join(" ")} >>` : "" };
  }

  function writeObjects(object: (id: number, value: string) => void, stream: (id: number, bytes: Uint8Array) => void) {
    if (!glyphId) return;
    stream(glyphId, utf8.encode("600 0 0 -200 600 800 d1\n"));
    for (const font of fonts) {
      const names = font.characters.map((_, i) => `/g${i + 1}`);
      object(font.id, `<< /Type /Font /Subtype /Type3 /FontBBox [0 -200 600 800] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << ${names.map(name => `${name} ${glyphId} 0 R`).join(" ")} >> /Encoding << /Type /Encoding /Differences [1 ${names.join(" ")}] >> /FirstChar 1 /LastChar ${names.length} /Widths [${names.map(() => 600).join(" ")}] /Resources << >> /ToUnicode ${font.mappingId} 0 R >>`);
      let map = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /InsightCanvasUnicode def\n/CMapType 2 def\n1 begincodespacerange\n<01> <FF>\nendcodespacerange\n";
      for (let i = 0; i < font.characters.length; i += 100) {
        const batch = font.characters.slice(i, i + 100);
        map += `${batch.length} beginbfchar\n${batch.map((char, j) => `<${hex(i + j + 1)}> <${pdfHexString(char).slice(4)}>`).join("\n")}\nendbfchar\n`;
      }
      map += "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";
      stream(font.mappingId, utf8.encode(map));
    }
  }

  return { overlay, writeObjects };
}
