import type { DashboardTile } from "../../../shared/types/dashboard";
import { ownAxisLabel } from "../design-system/axisLabels";

type Direction = "up" | "down" | null;
export interface StatisticalExportRecord {
  source: "column_comparison" | "wave_comparison" | "significance_detail" | "annotation";
  rowId: string;
  rowLabel: string;
  sourceRowLabel: string;
  rowKind: string;
  emphasis: string;
  columnId: string;
  columnLabel: string;
  comparedColumnId: string;
  comparedColumnLabel: string;
  waveId: string;
  waveLabel: string;
  comparedWaveId: string;
  comparedWaveLabel: string;
  breakoutColumnId: string;
  status: string;
  direction: Direction;
  pValue: number | null;
  confidence: number | null;
  reasons: string[];
  interpretation: string;
  raw: unknown;
}

/** Export stored evidence only. This module never runs or estimates a test. */
export function buildStatisticalExport(tile: DashboardTile) {
  const { result, appearance } = tile;
  const statistics = result.statistics;
  const report = statistics.significanceExecutionReport;
  const input = statistics.significanceExecutionInput;
  const rows = new Map(result.table.map(row => [row.optionId, row]));
  const inputRows = new Map(input?.rows.map(row => [row.id, row.label]) ?? []);
  const columns = new Map(result.columns.map(column => [column.id, column.label]));
  if (input?.method === "column_comparison") {
    for (const column of input.columns) if (!columns.has(column.id)) columns.set(column.id, column.label);
  }
  if (input?.method === "wave_comparison") {
    for (const column of input.breakoutColumns ?? []) if (!columns.has(column.id)) columns.set(column.id, column.label);
  }
  const waves = new Map<string, string>(input?.method === "wave_comparison" ? input.waves.map(wave => [wave.id, wave.label]) : []);
  const columnLabel = (id: string) => id ? ownAxisLabel(appearance, id) ?? columns.get(id) ?? id : "";
  const records: StatisticalExportRecord[] = [];
  function base(rowId: string): StatisticalExportRecord {
    const row = rows.get(rowId);
    return { source: "annotation", rowId, rowLabel: ownAxisLabel(appearance, rowId) ?? row?.label ?? inputRows.get(rowId) ?? rowId,
      sourceRowLabel: row?.label ?? inputRows.get(rowId) ?? "", rowKind: row ? row.presentation?.rowKind ?? "option" : "", emphasis: row ? row.presentation?.emphasis ?? "detail" : "",
      columnId: "", columnLabel: "", comparedColumnId: "", comparedColumnLabel: "", waveId: "", waveLabel: "",
      comparedWaveId: "", comparedWaveLabel: "", breakoutColumnId: "", status: "", direction: null,
      pValue: null, confidence: null, reasons: [], interpretation: "", raw: null };
  }
  const executionResult = report?.result;
  if (executionResult) for (const outcome of executionResult.outcomes) {
    const record = base(outcome.rowId);
    Object.assign(record, { source: executionResult.method, status: outcome.status, direction: outcome.statistics.direction,
      pValue: outcome.statistics.pValue, confidence: outcome.statistics.confidence, reasons: outcome.reasonCodes, raw: outcome });
    if ("columnId" in outcome) {
      Object.assign(record, { columnId: outcome.columnId, columnLabel: columnLabel(outcome.columnId),
        comparedColumnId: outcome.comparedColumnId, comparedColumnLabel: columnLabel(outcome.comparedColumnId) });
    } else {
      Object.assign(record, { waveId: outcome.waveId, waveLabel: waves.get(outcome.waveId) ?? outcome.waveId,
        comparedWaveId: outcome.comparedWaveId, comparedWaveLabel: waves.get(outcome.comparedWaveId) ?? outcome.comparedWaveId,
        breakoutColumnId: outcome.breakoutColumnId ?? "" });
    }
    const valid = report?.status === "executed" && report.inputAccepted && report.method === executionResult.method
      && outcome.status === "tested" && record.pValue !== null && Number.isFinite(record.pValue) && record.pValue >= 0 && record.pValue <= 1
      && record.confidence !== null && Number.isFinite(record.confidence) && record.confidence > 0 && record.confidence < 1;
    record.interpretation = valid
      ? record.direction ? `Sig ${record.direction === "up" ? "↑" : "↓"} (stored test)` : "Tested; no significant difference reported"
      : outcome.status === "tested" ? "Unverified test record; execution or statistics incomplete" : `Not a tested result: ${outcome.status}`;
    records.push(record);
  }
  for (const detail of statistics.significance.details) records.push({ ...base(detail.rowId), source: "significance_detail",
    columnId: detail.columnId, columnLabel: columnLabel(detail.columnId), status: detail.status, direction: detail.direction ?? null,
    confidence: detail.confidence, reasons: detail.reasonCodes, raw: detail,
    interpretation: `Stored significance detail (${detail.status}); use execution records for test evidence` });
  for (const annotation of result.annotations) records.push({ ...base(annotation.rowId), source: "annotation",
    columnId: annotation.columnId, columnLabel: columnLabel(annotation.columnId), status: "annotation", direction: annotation.direction,
    confidence: annotation.confidence, raw: annotation, interpretation: "Annotation only; test provenance unavailable" });

  const { details: _details, ...significance } = statistics.significance;
  const context = {
    schemaVersion: 1, method: statistics.significanceMethod, confidenceLevel: statistics.confidenceLevel,
    markersVisible: appearance.showAnnotations,
    significance, plan: statistics.significanceExecutionPlan,
    execution: report ? { method: report.method, status: report.status, inputAccepted: report.inputAccepted,
      reasonCodes: report.reasonCodes, unmetPrerequisites: report.unmetPrerequisites,
      comparisonScope: report.result?.comparisonScope ?? null, summary: report.result?.summary ?? null } : null,
    inputComparisonScope: input?.comparisonScope ?? null,
    columns: result.columns, // Preserve source labels even when authored labels differ.
    waves: input?.method === "wave_comparison" ? input.waves : [],
    note: "Stored evidence; no tests recomputed. Hidden markers are included. Annotation arrows alone are not proof of significance. Confidence is a proportion (0–1).",
  };
  // Summary-only analyses need no additional worksheet. Explicit unsupported,
  // deferred and placeholder states still deserve an explanation even without outcomes.
  const hasContext = records.length > 0 || ["unsupported", "placeholder", "eligible", "tested"].includes(significance.status)
    || report?.status === "deferred" || report?.status === "executed";
  const byRow = new Map<string, StatisticalExportRecord[]>();
  for (const record of records) {
    const existing = byRow.get(record.rowId) ?? [];
    existing.push(record); byRow.set(record.rowId, existing);
  }
  const unmatched = records.filter(record => !rows.has(record.rowId));
  function cellSummary(rowId: string, columnId: string) {
    return (byRow.get(rowId) ?? []).flatMap(record => {
      if (record.source === "wave_comparison") return []; // Wave IDs are not result-column IDs.
      const reciprocal = record.source === "column_comparison" && record.comparedColumnId === columnId;
      if (record.columnId !== columnId && !reciprocal) return [];
      const peer = reciprocal ? record.columnLabel : record.comparedColumnLabel;
      const peerId = reciprocal ? record.columnId : record.comparedColumnId;
      const direction = reciprocal && record.direction ? record.direction === "up" ? "down" : "up" : record.direction;
      let interpretation = record.interpretation;
      if (reciprocal && interpretation.startsWith("Sig ")) interpretation = `Sig ${direction === "up" ? "↑" : "↓"} (stored test)`;
      return [`${interpretation}${peerId ? ` vs ${peer} [${peerId}]` : ""}${record.pValue !== null ? `; p=${record.pValue}` : ""}${record.confidence !== null ? `; confidence=${record.confidence}` : ""}${record.reasons.length ? `; ${record.reasons.join(", ")}` : ""}${record.source !== "column_comparison" && direction ? `; arrow=${direction}` : ""}`];
    }).join("\n");
  }
  return { context, records, hasContext, byRow, unmatched, cellSummary };
}

export const statisticalRecordHeaders = ["Source", "Answer ID", "Answer", "Source answer", "Row kind", "Emphasis",
  "Column ID", "Column", "Compared column ID", "Compared column", "Wave ID", "Wave", "Compared wave ID", "Compared wave",
  "Breakout column ID", "Outcome status", "Direction", "P value", "Confidence (0–1)", "Reason codes", "Interpretation", "Stored record (JSON)"];
export function statisticalRecordCells(record: StatisticalExportRecord): (string | number)[] {
  return [record.source, record.rowId, record.rowLabel, record.sourceRowLabel, record.rowKind, record.emphasis,
    record.columnId, record.columnLabel, record.comparedColumnId, record.comparedColumnLabel, record.waveId, record.waveLabel,
    record.comparedWaveId, record.comparedWaveLabel, record.breakoutColumnId, record.status, record.direction ?? "",
    record.pValue ?? "", record.confidence ?? "", record.reasons.join("; "), record.interpretation, JSON.stringify(record.raw)];
}

/** Chunk context so large audience dictionaries do not exceed Excel's cell limit.
 * Concatenate the ordered parts to reconstruct the JSON document. */
export function statisticalContextRows(context: ReturnType<typeof buildStatisticalExport>["context"]): string[][] {
  const json = JSON.stringify(context);
  const parts: string[] = [];
  for (let start = 0; start < json.length;) {
    let end = Math.min(start + 30000, json.length);
    // Do not divide a UTF-16 surrogate pair between worksheet cells.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    parts.push(json.slice(start, end)); start = end;
  }
  return parts.map((part, index) => [parts.length === 1 ? "Context (JSON)" : `Context JSON part ${index + 1}/${parts.length} (concatenate)`, part]);
}
