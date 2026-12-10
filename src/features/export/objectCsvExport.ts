import { buildStatisticalExport } from "./statisticalExport";
import type { DashboardDraft, DashboardTile } from "../../../shared/types/dashboard";
import { analyticalBase, analyticalCell } from "../../../shared/analytics/resultCells";
import { ownAxisLabel } from "../design-system/axisLabels";
import { importedMeasureBasesNeedRefresh } from "../data/importedDatasetAnalytics";
import { heatmapMetricIssue } from "../analytics/heatmapModel";
import { resultWeightingLabel } from "../../../shared/analytics/weightingLabel";
import { assertExportResultsCurrent } from "./exportIntegrity";

function csvCell(value: string | number | undefined) {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = value ?? "";
  // Keep labels as text when opened by spreadsheet software. Quoting alone
  // does not stop formulas; numeric negative values remain numeric above.
  if (/^[\s\u0000-\u001F\uFEFF]*[=+@＝＋＠－-]|^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** All stored result rows/columns, including those outside a table's viewport. */
export function buildObjectCsv(dashboard: DashboardDraft, pageId: string, tileId: string): string {
  const page = dashboard.pages.find(candidate => candidate.id === pageId);
  const tile = page?.tiles.find(candidate => candidate.id === tileId && !candidate.hidden);
  if (!page || !tile) throw new Error("Select a visible chart or table before exporting.");
  assertExportResultsCurrent([{ ...page, tiles: [tile], elements: [] }], dashboard.pages);
  return serializeTile(tile);
}

function serializeTile(tile: DashboardTile): string {
  const result = tile.result;
  if (tile.visualization === "heatmap") {
    const issue = heatmapMetricIssue(result);
    if (issue) throw new Error(issue);
  }
  if (importedMeasureBasesNeedRefresh(result)) throw new Error("Refresh the analysis before exporting: its cached numeric sample bases are unverified.");
  for (const row of result.table) for (const column of result.columns) {
    if (analyticalBase(result, row, column.id) === null) throw new Error("Refresh the analysis before exporting: a cell base is missing or invalid.");
  }
  const stats = buildStatisticalExport(tile);
  const labels = result.columns.map(column => ownAxisLabel(tile.appearance, column.id) ?? column.label);
  const context = [
    tile.title || tile.name, result.metadataRefs.dataset, result.metadataRefs.question,
    result.metric.label, result.metric.valueFormat === "percent" ? "Percent (0–100)" : result.metric.valueFormat,
    resultWeightingLabel(result), result.weighting.id ?? "",
    result.metadataRefs.breakBy,
    result.query.filters.map(filter => `${filter.field}: ${filter.values.join(" OR ")}`).join("; ") || "All respondents",
  ];
  const encodedContext = JSON.stringify(stats.context);
  const rows: (string | number | undefined)[][] = [
    ["Visual", "Dataset", "Question", "Metric", "Value format", "Weighting", "Weight ID", "Compare by", "Filters (IDs)",
      "Answer ID", "Answer", ...labels, ...labels.map(label => `${label} — Base`), "Base definition", "Notes", "Warnings",
      ...labels.map(label => `${label} — Statistical context`), "Row kind", "Emphasis", "Statistical context (JSON)",
      "Row statistical records (JSON)", "Unmatched statistical records (JSON; first row only)"],
    ...result.table.map((row, index) => [
      ...context, row.optionId, ownAxisLabel(tile.appearance, row.optionId) ?? row.label,
      ...result.columns.map(column => analyticalCell(result, row, column.id).value ?? undefined),
      ...result.columns.map(column => row.bases[column.id]),
      result.weighting.applied ? "Weighted analytical base per result cell" : result.query.weight ? "Weight requested; weighting unverified" : "Unweighted analytical base per result cell",
      result.notes.join("\n"), result.warnings.join("\n"),
      ...result.columns.map(column => stats.cellSummary(row.optionId, column.id)),
      row.presentation?.rowKind ?? "option", row.presentation?.emphasis ?? "detail", encodedContext,
      JSON.stringify(stats.byRow.get(row.optionId) ?? []), index === 0 ? JSON.stringify(stats.unmatched) : "",
    ]),
  ];
  if (!result.table.length) rows.push([
    ...context, "", "", ...result.columns.flatMap(() => ["", ""]), "", result.notes.join("\n"), result.warnings.join("\n"),
    ...result.columns.map(() => ""), "", "", encodedContext, "[]", JSON.stringify(stats.unmatched),
  ]);
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function downloadObjectCsv(dashboard: DashboardDraft, pageId: string, tileId: string): void {
  const csv = buildObjectCsv(dashboard, pageId, tileId);
  const tile = dashboard.pages.find(page => page.id === pageId)!.tiles.find(candidate => candidate.id === tileId)!;
  const label = (tile.title || tile.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96) || "analysis";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${label}-results.csv`;
  try { link.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 0); }
}
