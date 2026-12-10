import type { DashboardDraft, DashboardTile } from "../../../shared/types/dashboard";
import { canvasHeight, canvasWidth } from "../builder/builderConstants";
import { analysisTileSvg } from "./analysisVisualExport";
import { assertExportResultsCurrent } from "./exportIntegrity";

const svgNs = "http://www.w3.org/2000/svg";
const chartKinds = new Set(["vertical_bar", "horizontal_bar", "grouped_bar", "stacked_bar", "line_chart", "donut"]);
const elements = new Set(["g", "rect", "circle", "line", "polyline", "path", "text", "defs", "linearGradient", "radialGradient", "stop"]);
const attributes = new Set(["x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "d", "points",
  "fill", "stroke", "stroke-width", "stroke-dasharray", "id", "offset", "stop-color", "stop-opacity", "font-family", "font-size",
  "font-weight", "text-anchor", "opacity"]);
const safePaint = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%+eE/-]+\)|url\(#[a-z][\w-]*\))$/i;

export function canExportObjectSvg(tile: DashboardTile | undefined) {
  return !!tile && !tile.hidden && chartKinds.has(tile.visualization);
}

/** Release only visible artwork, not the renderer's data-* analysis annotations. */
function copyStaticArtwork(from: Element, target: XMLDocument): Element {
  if (from.namespaceURI !== svgNs || !elements.has(from.localName)) throw new Error("This chart uses an unsupported SVG element.");
  const element = target.createElementNS(svgNs, from.localName);
  for (const attr of from.attributes) {
    if (attr.name.startsWith("data-") && !attr.namespaceURI) continue;
    if (attr.namespaceURI || !attributes.has(attr.name)) throw new Error("This chart uses an unsupported SVG attribute.");
    if ((attr.name === "fill" || attr.name === "stroke" || attr.name === "stop-color") && !safePaint.test(attr.value.trim())) {
      throw new Error("Use a standard solid color or built-in gradient before exporting this chart as SVG.");
    }
    element.setAttribute(attr.name, attr.value);
  }
  for (const node of from.childNodes) {
    if (node.nodeType === 1) element.append(copyStaticArtwork(node as Element, target));
    else if (node.nodeType === 3 && from.localName === "text") element.append(target.createTextNode(node.textContent ?? ""));
    else if ((node.textContent ?? "").trim()) throw new Error("This chart uses unsupported SVG content.");
  }
  return element;
}

export function buildObjectSvg(dashboard: DashboardDraft, pageId: string, tileId: string): string {
  const page = dashboard.pages.find(candidate => candidate.id === pageId);
  const tile = page?.tiles.find(candidate => candidate.id === tileId);
  if (!page || !tile || !canExportObjectSvg(tile)) throw new Error("Select a visible bar, line, or donut chart before exporting SVG.");
  const { x, y, width, height } = tile.layout;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
    x + width > canvasWidth || y + height > canvasHeight) throw new Error("Move the complete chart inside the page before exporting SVG.");
  assertExportResultsCurrent([{ ...page, tiles: [tile], elements: [] }], dashboard.pages);
  const parse = new DOMParser();
  const visual = parse.parseFromString(`<svg xmlns="${svgNs}">${analysisTileSvg(tile)}</svg>`, "image/svg+xml");
  const artwork = visual.documentElement.firstElementChild;
  if (visual.documentElement.namespaceURI !== svgNs || !artwork || artwork.nextElementSibling) throw new Error("This chart could not be exported as standalone SVG.");
  const result = parse.parseFromString(`<svg xmlns="${svgNs}"/>`, "image/svg+xml");
  for (const [key, value] of Object.entries({ width: width + 2, height: height + 2, viewBox: `${x - 1} ${y - 1} ${width + 2} ${height + 2}` })) {
    result.documentElement.setAttribute(key, String(value));
  }
  result.documentElement.setAttribute("role", "img");
  const title = result.createElementNS(svgNs, "title");
  title.textContent = tile.title || tile.name;
  result.documentElement.append(title, copyStaticArtwork(artwork, result));
  return new XMLSerializer().serializeToString(result);
}

export function downloadObjectSvg(dashboard: DashboardDraft, pageId: string, tileId: string) {
  const content = buildObjectSvg(dashboard, pageId, tileId);
  const tile = dashboard.pages.find(page => page.id === pageId)!.tiles.find(candidate => candidate.id === tileId)!;
  const name = (tile.title || tile.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96) || "analysis";
  const url = URL.createObjectURL(new Blob([content], { type: "image/svg+xml;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.svg`;
  try { link.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 0); }
}
