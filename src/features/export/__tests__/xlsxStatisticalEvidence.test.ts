import { describe, expect, it } from "vitest";
import { statisticalExportFixture } from "../__fixtures__/statisticalExportFixture";
import { buildXlsxBlob, buildXlsxWorkbookPlan } from "../coreDocumentExports";

describe("Excel stored statistical evidence", () => {
  it("adds linked worksheets without replacing the existing results or rewriting the draft", async () => {
    const draft = statisticalExportFixture();
    const before = structuredClone(draft);
    const sheets = buildXlsxWorkbookPlan(draft, draft.pages);
    const result = sheets.find(sheet => sheet.name.includes("Audience comparisons") && !sheet.name.includes("Stats"));
    const [column, wave] = sheets.filter(sheet => sheet.name.includes("Stats"));
    expect(result?.rows.flat()).toContain(42.125);
    expect(column.rows).toContainEqual(["Results sheet", result!.name]);
    expect(column.rows).toContainEqual(["Markers in visual", "Hidden"]);
    expect(column.rows.flat()).toContain(0.00123456789);
    expect(column.rows.flat()).toContain("Annotation only; test provenance unavailable");
    expect(column.rows.flat()).toContain("removed-answer");
    expect(wave.rows.flat()).toContain("Previous study");
    const workbook = new TextDecoder().decode(await buildXlsxBlob(draft, draft.pages).arrayBuffer());
    expect(workbook).toContain("0.00123456789</v>");
    expect(workbook).toContain("Annotation only; test provenance unavailable");
    expect(workbook).not.toContain("<f>");
    expect(draft).toEqual(before);
  });

  it("does not treat a stored but unexecuted comparison as verified", () => {
    const draft = statisticalExportFixture();
    draft.pages[0].tiles[0].result.statistics.significanceExecutionReport!.status = "deferred";
    const ledger = buildXlsxWorkbookPlan(draft, draft.pages).find(sheet => sheet.name.includes("Stats"))!;
    expect(ledger.rows.flat()).toContain("Unverified test record; execution or statistics incomplete");
    expect(ledger.rows.flat()).not.toContain("Sig ↑ (stored test)");
  });
});
