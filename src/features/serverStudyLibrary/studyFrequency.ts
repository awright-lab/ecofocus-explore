import type { ImportedDatasetRecord } from "../../../shared/types/dashboard";

type Entry = { kind: "category"; label: string; count: number };
type Distribution =
  | { available: true; entries: Entry[]; other: number }
  | { available: false; message: string };
export type StudyFrequency = {
  total: number;
  answered: number;
  blank: number;
  distribution: Distribution;
};

const maxRows = 50_000;
const encoded = new TextEncoder();

export function studyFrequency(study: ImportedDatasetRecord, fieldIndex: number): StudyFrequency | null {
  const field = study.fields[fieldIndex];
  if (!Number.isSafeInteger(fieldIndex) || !field || study.rows.length !== study.rowCount ||
      study.rowCount < 1 || study.rowCount > maxRows) return null;
  const counts = new Map<string, number>();
  let blank = 0, bytes = 0, unavailable: string | undefined;
  for (const row of study.rows) {
    const value = (Object.prototype.hasOwnProperty.call(row, field.sourceColumn) ? row[field.sourceColumn] : "").trim();
    if (!value) { blank++; continue; }
    if (unavailable) continue;
    const existing = counts.get(value);
    if (existing !== undefined) { counts.set(value, existing + 1); continue; }
    const size = encoded.encode(value).byteLength;
    if (size > 256) unavailable = "A response exceeds 256 UTF-8 bytes.";
    else if (counts.size >= 512 || bytes + size > 65_536) unavailable = "There are too many distinct responses to show an exact frequency table.";
    else { counts.set(value, 1); bytes += size; }
    if (unavailable) counts.clear();
  }
  const total = study.rows.length, answered = total - blank;
  if (unavailable) return { total, answered, blank, distribution: { available: false, message: unavailable } };
  const entries = Array.from(counts, ([label, count]): Entry => ({ kind: "category", label, count }))
    .sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)).slice(0, 10);
  return { total, answered, blank, distribution: { available: true, entries, other: answered - entries.reduce((sum, entry) => sum + entry.count, 0) } };
}

export function frequencyRows(summary: StudyFrequency) {
  if (!summary.distribution.available) return [];
  return [
    ...summary.distribution.entries,
    ...(summary.distribution.other ? [{ kind: "other" as const, label: "Other (remaining responses)", count: summary.distribution.other }] : []),
  ];
}

function csvText(value: string) {
  const spreadsheetSafe = /^[\s\u0000-\u001f]*[=+@-]/u.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + spreadsheetSafe.replaceAll('"', '""') + '"';
}

/** Aggregate output only. A zero denominator yields an empty percentage cell. */
export function studyFrequencyCsv(summary: StudyFrequency, fieldLabel: string): string | null {
  if (!summary.distribution.available) return null;
  const rows = frequencyRows(summary).map(({ kind, label, count }) => [
    csvText(fieldLabel), kind, csvText(label), count, summary.answered, summary.blank,
    summary.answered ? (count / summary.answered * 100).toFixed(1) : "",
  ].join(","));
  rows.push([csvText(fieldLabel), "blank", csvText("Blank responses"), summary.blank, summary.answered, summary.blank, ""].join(","));
  return ["Field,Kind,Response,Count,Nonblank base,Blank responses,Percent of nonblank", ...rows].join("\r\n") + "\r\n";
}
