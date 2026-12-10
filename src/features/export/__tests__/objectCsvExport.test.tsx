// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { statisticalExportFixture } from "../__fixtures__/statisticalExportFixture";
import { BuilderHeader } from "../../builder/components/BuilderChrome";
import { createReportRecord } from "../../document/workspacePersistence";
import { buildObjectCsv } from "../objectCsvExport";

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("downloads only the selected table's aggregate results from the actual Export menu", async () => {
  const dashboard = statisticalExportFixture(), page = dashboard.pages[0], tile = page.tiles[0];
  const saved = structuredClone(dashboard), noop = () => undefined;
  const onExport = vi.fn(), createUrl = vi.fn((_blob: Blob | MediaSource) => "blob:synthetic-test");
  vi.stubGlobal("Blob", NodeBlob);
  const BrowserURL = URL;
  vi.stubGlobal("URL", class extends BrowserURL {
    static createObjectURL = createUrl;
    static revokeObjectURL = vi.fn();
  });
  let filename = "";
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  try {
    await act(async () => root.render(<BuilderHeader dashboard={dashboard} activeProductMode="story" setActiveProductMode={noop}
      reports={[createReportRecord(dashboard)]} activeReportId={dashboard.id} activePageId={page.id} selectedTileId={tile.id}
      onOpenReport={noop} onCreateReport={noop} onDuplicateReport={noop} canUndo={false} canRedo={false} onUndo={noop} onRedo={noop}
      onExport={onExport} onOpenPublished={noop} onPublish={noop} onUnpublish={noop} onHome={noop} onSearch={noop} onHelp={noop} />));
    const menu = host.querySelector<HTMLDetailsElement>("details.export-menu")!;
    menu.open = true;
    const button = [...menu.querySelectorAll("button")].find(el => el.textContent?.includes("Selected chart or table (CSV)"))!;
    await act(async () => button.click());
    expect(filename).toBe("audience-comparisons-results.csv");
    expect(menu.open).toBe(false);
    expect(onExport).not.toHaveBeenCalled();
    const output = await (createUrl.mock.calls[0][0] as unknown as NodeBlob).text();
    expect(output).toContain("42.125");
    expect(output).toContain("0.00123456789");
    expect(output).toContain("removed-answer");
    expect(output).not.toContain("Wave comparisons");
    expect(output).toContain("\"'=Research summary\",0,");
    expect(dashboard).toEqual(saved);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("rejects hidden tiles, mismatched analysis settings and invalid bases", () => {
  const dashboard = statisticalExportFixture(), page = dashboard.pages[0], tile = page.tiles[0];
  tile.hidden = true;
  expect(() => buildObjectCsv(dashboard, page.id, tile.id)).toThrow("Select a visible chart or table");
  tile.hidden = false;
  const query = tile.query;
  tile.query = { ...query, confidenceLevel: 0.9 };
  expect(() => buildObjectCsv(dashboard, page.id, tile.id)).toThrow(/Refresh/);
  tile.query = query;
  tile.result.table[0].bases.gen_z = -1;
  expect(() => buildObjectCsv(dashboard, page.id, tile.id)).toThrow(/cell base/);
});

it("keeps display labels as text and does not turn an unavailable value into zero", () => {
  const dashboard = statisticalExportFixture(), page = dashboard.pages[0], tile = page.tiles[0], row = tile.result.table[0];
  tile.appearance.axisLabelOverrides[row.optionId] = " \t＝untrusted";
  row.bases.gen_z = 0;
  const csv = buildObjectCsv(dashboard, page.id, tile.id);
  expect(csv).toContain("\"' \t＝untrusted\",\"\",");
  expect(csv).toContain("Row statistical records");
});
