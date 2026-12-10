import { expect, it } from "vitest";
import { initialDashboard } from "../../document/documentSeeds";
import { buildPdfBlob } from "../coreDocumentExports";
import { pdfHexString, pdfXmpMetadata } from "../pdfMetadata";

const rasterize = async () => "data:image/jpeg;base64,/9j/2Q==";

it("preserves Unicode title strings and escapes XMP markup", () => {
  expect(pdfHexString("Café 🧭")).toBe("FEFF00430061006600E90020D83EDDED");
  expect(pdfHexString("\u0000\uD800")).toBe("FEFFFFFDFFFD");
  expect(pdfXmpMetadata("A & <B> '\" 🧭")).toContain("A &amp; &lt;B&gt; &apos;&quot; 🧭");
  expect(pdfXmpMetadata("Report")).not.toContain("pdfuaid");
});

it("bookmarks exported slides in visual order and keeps all cross-reference offsets valid", async () => {
  const page = { ...structuredClone(initialDashboard.pages[0]), tiles: [], elements: [] };
  const pages = [{ ...page, id: "later", order: 2, title: " " }, { ...page, order: 1, title: "Résumé (Q4)" }];
  const original = structuredClone(pages);
  const blob = await buildPdfBlob(pages, rasterize, undefined, "Report & 🧭");
  const bytes = Buffer.from(await blob.arrayBuffer()), pdf = bytes.toString("latin1");
  expect(blob.type).toBe("application/pdf");
  expect(pdf).toContain("/Kids [7 0 R 11 0 R] /Count 2");
  expect(pdf).toContain("/Outlines 13 0 R");
  expect(pdf).toContain("/Title <" + pdfHexString("Résumé (Q4)") + "> /Parent 13 0 R /Dest [7 0 R /Fit] /Next 12 0 R");
  expect(pdf).toContain("/Title <" + pdfHexString("Page 2") + "> /Parent 13 0 R /Dest [11 0 R /Fit] /Prev 8 0 R");
  expect(pdf).toContain("/Title <" + pdfHexString("Report & 🧭") + ">");
  expect(pdf).toContain("/Info 3 0 R");
  expect(bytes.toString("utf8")).toContain("Report &amp; 🧭");
  const xref = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
  expect(pdf.slice(xref, xref + 4)).toBe("xref");
  const entries = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)];
  expect(entries).toHaveLength(13);
  for (const [index, [, offset]] of entries.entries()) {
    const reference = (index + 1) + " 0 obj\n";
    expect(pdf.slice(Number(offset), Number(offset) + reference.length)).toBe(reference);
  }
  expect(pages).toEqual(original);
});

it("writes a fallback title and no dangling outline for an empty export", async () => {
  const pdf = await (await buildPdfBlob([], rasterize, undefined, " ")).text();
  expect(pdf).not.toContain("/Outlines");
  expect(pdf).toContain("InsightCanvas report");
});
