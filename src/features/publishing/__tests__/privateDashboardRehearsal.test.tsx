import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { runMockAnalyticsQuery } from "../../../../shared/mock/analytics";
import { initialDashboard } from "../../document/documentSeeds";
import { PrivateDashboardRehearsalView } from "../PrivateDashboardRehearsalView";
import { buildPrivateDashboardRehearsal, privateDashboardSchema } from "../privateDashboardRehearsal";

function setup() {
  const draft = structuredClone(initialDashboard);
  const page = draft.pages[0], tile = page.tiles[0];
  const result = runMockAnalyticsQuery({ dataset: "ecofocus_2025", question: "Q_PACKAGING_TRUST", breakBy: "SUMMARY",
    filters: [], weight: null, metric: "column_percent", chartType: "table", confidenceLevel: 0.95 });
  Object.assign(tile, { result, query: result.query, visualization: "table", hidden: false, derivedOutput: undefined,
    source: { kind: "question", id: "PRIVATE_QUESTION_ID", label: "PRIVATE_SOURCE_LABEL" }, title: "PRIVATE_TILE_TITLE" });
  tile.result.notes.push("PRIVATE_NOTES");
  draft.title = "PRIVATE_DRAFT_TITLE";
  page.title = "PRIVATE_PAGE_TITLE";
  const hidden = { ...structuredClone(tile), id: "PRIVATE_HIDDEN_TILE", hidden: true };
  page.tiles = [tile, hidden];
  const other = { ...structuredClone(page), id: "PRIVATE_OTHER_PAGE", order: 2 };
  draft.pages = [page, other];
  Object.assign(draft, { rawRows: [{ name: "PRIVATE_RESPONDENT" }], auditTrail: "PRIVATE_EDIT_HISTORY" });
  const review = { title: "Packaging overview", pages: [{ pageId: page.id, title: "Reviewed overview",
    tables: [{ tileId: tile.id, title: "Approved <sample & title>" }] }] };
  return { draft, tile, hidden, review, result };
}

it("serializes and renders only reviewed titles and trusted display values", () => {
  const { draft, review, result } = setup();
  const original = structuredClone(draft);
  const next = buildPrivateDashboardRehearsal(draft, review);
  const wire = JSON.stringify(next);
  expect(Object.keys(next).sort()).toEqual(["pages", "schema", "title"]);
  expect(next.schema).toBe(privateDashboardSchema);
  expect(next.pages).toHaveLength(1);
  expect(next.pages[0].tables).toHaveLength(1);
  expect(next.pages[0].tables[0].rows.map(row => row.values)).toEqual(result.table.map(row => result.columns.map(col => row.values[col.id])));
  expect(wire).not.toMatch(/PRIVATE_|localExecution|metadataRefs|sourceId|importedDatasets|confidenceLevel|viewerPath|statistics|denominator|tileId|pageId/);
  const markup = renderToStaticMarkup(<PrivateDashboardRehearsalView dashboard={JSON.parse(wire)} />);
  expect(markup).toContain("Approved &lt;sample &amp; title&gt;");
  expect(markup).toContain("Read-only synthetic dashboard");
  expect(markup).toContain('scope="row"');
  expect(markup).not.toMatch(/PRIVATE_|<button|<form|<a |<input/);
  expect(draft).toEqual(original);
});

it("keeps the viewer copy immutable and separate from subsequent draft edits", () => {
  const { draft, review, tile } = setup();
  const pkg = buildPrivateDashboardRehearsal(draft, review), before = JSON.stringify(pkg);
  review.pages[0].tables[0].title = "Changed title";
  tile.result.table[0].label = "Changed row";
  expect(JSON.stringify(pkg)).toBe(before);
  expect(Object.isFrozen(pkg.pages[0].tables[0].rows[0].values)).toBe(true);
  expect(() => buildPrivateDashboardRehearsal(draft, review)).toThrow(/Refresh/);
});

it("rejects hidden tables, wrong-page selections, and duplicate or unreviewed pages", () => {
  const { draft, review, hidden } = setup();
  expect(() => buildPrivateDashboardRehearsal(draft, { ...review, pages: [] })).toThrow(/distinct pages/);
  expect(() => buildPrivateDashboardRehearsal(draft, { ...review, pages: [...review.pages, ...review.pages] })).toThrow(/distinct pages/);
  expect(() => buildPrivateDashboardRehearsal(draft, { ...review, pages: [{ ...review.pages[0], pageId: "does-not-exist" }] })).toThrow(/distinct visible/);
  review.pages[0].tables[0].tileId = hidden.id;
  expect(() => buildPrivateDashboardRehearsal(draft, review)).toThrow(/built-in sample/);
});

it("refuses stale, edited, provider-backed, or private source identities", () => {
  const edited = setup();
  const column = edited.tile.result.columns[0].id;
  edited.tile.result.table[0].values[column] += 1;
  expect(() => buildPrivateDashboardRehearsal(edited.draft, edited.review)).toThrow(/Refresh/);
  const stale = setup();
  stale.tile.query = { ...stale.tile.query, confidenceLevel: 0.9 };
  expect(() => buildPrivateDashboardRehearsal(stale.draft, stale.review)).toThrow(/current/);
  const imported = setup();
  imported.tile.query = { ...imported.tile.query, sourceIdentity: { kind: "imported", datasetId: "PRIVATE_DATASET", datasetLabel: "Private", primaryFieldId: "x", primaryFieldLabel: "x" } };
  expect(() => buildPrivateDashboardRehearsal(imported.draft, imported.review)).toThrow(/built-in sample/);
});

it("rejects selection paths that would hide unrehearsed scope and rejects blank reviewed titles", () => {
  const { draft, review, tile } = setup();
  expect(() => buildPrivateDashboardRehearsal(draft, { ...review, title: " " })).toThrow(/display title/);
  tile.query = { ...tile.query, weight: "weightvar" };
  expect(() => buildPrivateDashboardRehearsal(draft, review)).toThrow(/unweighted/);
});
