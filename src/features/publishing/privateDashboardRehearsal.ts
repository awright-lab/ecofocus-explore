import { analyticalBase, analyticalCell } from "../../../shared/analytics/resultCells";
import { analysisSettingsMatch } from "../../../shared/analytics/queryFreshness";
import { runMockAnalyticsQuery } from "../../../shared/mock/analytics";
import type { AnalyticsQueryRequest, AnalyticsQueryResponse } from "../../../shared/types/analytics";
import type { DashboardDraft, DashboardTile } from "../../../shared/types/dashboard";

export const privateDashboardSchema = "private-dashboard-rehearsal-v1" as const;

export interface PrivateDashboardReview {
  title: string;
  pages: readonly {
    pageId: string;
    title: string;
    tables: readonly { tileId: string; title: string }[];
  }[];
}
export type PrivateDashboardPackage = Readonly<{
  schema: typeof privateDashboardSchema;
  title: string;
  pages: readonly Readonly<{
    title: string;
    tables: readonly Readonly<{
      title: string;
      unit: "Column percent";
      columns: readonly string[];
      rows: readonly Readonly<{
        label: string;
        values: readonly (number | null)[];
      }>[];
    }>[];
  }>[];
}>;

function displayTitle(value: string): string {
  const text = value.trim();
  if (!text || text.length > 120 || /[\u0000-\u001f\u007f]/u.test(text)) throw new Error("Review the display title (1–120 characters).");
  return text;
}

function reviewedTable(result: AnalyticsQueryResponse) {
  if (result.columns.length < 1 || result.columns.length > 12 || result.table.length < 1 || result.table.length > 50) {
    throw new Error("Choose a smaller synthetic table for this rehearsal.");
  }
  const columns = new Set(result.columns.map(col => col.id));
  const rows = new Set(result.table.map(row => row.optionId));
  if (columns.size !== result.columns.length || rows.size !== result.table.length) throw new Error("The reviewed table has ambiguous rows or columns.");
  return {
    columns: Object.freeze(result.columns.map(col => displayTitle(col.label))),
    rows: Object.freeze(result.table.map(row => Object.freeze({
      label: displayTitle(row.label),
      values: Object.freeze(result.columns.map(({ id }) => {
        const base = analyticalBase(result, row, id);
        const cell = analyticalCell(result, row, id);
        if (base === null || cell.status === "rerun_required" || cell.status === "invalid"
          || (cell.status === "available" && (cell.value < 0 || cell.value > 100))) {
          throw new Error("The reviewed table has an invalid percentage or denominator.");
        }
        return cell.value;
      })),
    }))),
  };
}

function syntheticTable(tile: DashboardTile) {
  const q = tile.query;
  const current = tile.result;
  if (tile.hidden || tile.visualization !== "table" || tile.derivedOutput || (tile.source && tile.source.kind !== "question") ||
      q.chartType !== "table" || q.breakBy !== "SUMMARY" || q.metric !== "column_percent" || q.weight !== null || q.filters.length ||
      q.authoredVariableSet || (q.comparisonMode && q.comparisonMode !== "none") || q.comparisonDatasets?.length ||
      [q.sourceIdentity, current.query.sourceIdentity, current.metadataRefs.source].some(source => source && source.kind !== "seeded") ||
      q.sourceRef || q.sourceIdentity?.sourceRef || current.query.sourceRef || current.query.sourceIdentity?.sourceRef ||
      current.metadataRefs.source?.sourceRef || tile.source?.sourceRef || current.localExecution || current.calculationInputs ||
      !analysisSettingsMatch(q, current.query)) {
    throw new Error("Choose a current, unweighted summary table from the built-in sample.");
  }
  const sampleQuery: AnalyticsQueryRequest = {
    dataset: q.dataset, question: q.question, breakBy: "SUMMARY", filters: [], weight: null,
    metric: "column_percent", chartType: "table", confidenceLevel: q.confidenceLevel,
  };
  // Never promote a provider result based on a label or a client-supplied flag.
  // Take values/labels from the known fixture and require the displayed
  // synthetic table to match it. Neither query nor raw data enter the package.
  const trusted = runMockAnalyticsQuery(sampleQuery);
  if (current.metric.id !== trusted.metric.id || current.metric.valueFormat !== "percent" || current.weighting.applied ||
      current.columns.length !== trusted.columns.length || current.table.length !== trusted.table.length ||
      current.columns.some((col, i) => col.id !== trusted.columns[i].id) ||
      current.table.some((row, i) => row.optionId !== trusted.table[i].optionId ||
        current.columns.some(({ id }) => analyticalBase(current, row, id) !== analyticalBase(trusted, trusted.table[i], id))) ||
      JSON.stringify(reviewedTable(current)) !== JSON.stringify(reviewedTable(trusted))) {
    throw new Error("Refresh the table against the built-in sample before creating the viewer copy.");
  }
  return reviewedTable(trusted);
}

/** Offline rehearsal only. A future server must authorize and review a
 * production publication before persisting or returning any contents. */
export function buildPrivateDashboardRehearsal(report: DashboardDraft, review: PrivateDashboardReview): PrivateDashboardPackage {
  if (!review.pages.length || review.pages.length > 20 || new Set(review.pages.map(page => page.pageId)).size !== review.pages.length) {
    throw new Error("Review 1–20 distinct pages for the viewer copy.");
  }
  const pages = review.pages.map(selection => {
    const matches = report.pages.filter(page => page.id === selection.pageId);
    if (matches.length !== 1 || !selection.tables.length || selection.tables.length > 8 ||
        new Set(selection.tables.map(table => table.tileId)).size !== selection.tables.length) {
      throw new Error("Review 1–8 distinct visible tables on each selected page.");
    }
    return Object.freeze({
      title: displayTitle(selection.title),
      tables: Object.freeze(selection.tables.map(table => {
        const tiles = matches[0].tiles.filter(tile => tile.id === table.tileId);
        if (tiles.length !== 1) throw new Error("Choose a table from its selected page.");
        return Object.freeze({ title: displayTitle(table.title), unit: "Column percent" as const, ...syntheticTable(tiles[0]) });
      })),
    });
  });
  return Object.freeze({ schema: privateDashboardSchema, title: displayTitle(review.title), pages: Object.freeze(pages) });
}
