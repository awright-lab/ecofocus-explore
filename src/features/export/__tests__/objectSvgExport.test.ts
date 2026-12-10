// @vitest-environment jsdom
import { expect, it } from "vitest";
import { runMockAnalyticsQuery } from "../../../../shared/mock/analytics";
import { initialDashboard } from "../../document/documentSeeds";
import { buildObjectSvg, canExportObjectSvg } from "../objectSvgExport";

function fixture() {
  const draft = structuredClone(initialDashboard);
  const page = draft.pages[0], tile = page.tiles[0];
  tile.title = "Vector <sample> & results";
  tile.layout = { x: 35, y: 20, width: 1000, height: 680, zIndex: 1 };
  tile.result = runMockAnalyticsQuery({ dataset: "ecofocus_2025", question: "Q_PACKAGING_TRUST",
    breakBy: "GENERATION", filters: [], weight: "weightvar", metric: "column_percent", chartType: "grouped_bar", confidenceLevel: 0.95 });
  tile.query = tile.result.query;
  tile.visualization = "grouped_bar";
  tile.hidden = false;
  tile.appearance.showAnnotations = false;
  return { draft, page, tile };
}

it("exports one scalable chart with static, visible content only", () => {
  const { draft, page, tile } = fixture();
  const original = structuredClone(draft);
  const svg = buildObjectSvg(draft, page.id, tile.id);
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(parsed.documentElement.getAttribute("viewBox")).toBe("34 19 1002 682");
  expect(parsed.querySelector("title")?.textContent).toBe(tile.title);
  expect(parsed.querySelectorAll("rect").length).toBeGreaterThan(3);
  expect(parsed.querySelectorAll("text").length).toBeGreaterThan(3);
  expect(svg).not.toMatch(/data-\w+=|<script|<image|<foreignObject|href=/);
  expect(draft).toEqual(original);
});

it("refuses hidden, unsupported, stale, outside-page, and external paint selections", () => {
  const { draft, page, tile } = fixture();
  const draw = () => buildObjectSvg(draft, page.id, tile.id);
  tile.hidden = true;
  expect(draw).toThrow(/visible/);
  tile.hidden = false;
  tile.visualization = "table";
  expect(canExportObjectSvg(tile)).toBe(false);
  expect(draw).toThrow(/visible/);
  tile.visualization = "grouped_bar";
  const query = tile.query;
  tile.query = { ...query, confidenceLevel: 0.9 };
  expect(draw).toThrow(/Refresh/);
  tile.query = query;
  tile.layout.x = -20;
  expect(draw).toThrow(/inside/);
  tile.layout.x = 35;
  tile.appearance.background = 'url(https://example.invalid/graphic)';
  expect(draw).toThrow(/standard solid color/);
});
