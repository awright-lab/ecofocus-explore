import { useId, useMemo, useState } from "react";
import type { ImportedDatasetRecord } from "../../../shared/types/dashboard";
import { activeIdentity, sameIdentity } from "../sessionAdapter/sessionAdapter";
import { FrequencyReportControls } from "./FrequencyReportControls";
import { isLocalFrequencyReportMode, type FrequencyReportView } from "./localFrequencyReports";
import { frequencyRows, studyFrequency, studyFrequencyCsv } from "./studyFrequency";

/** Only the authenticated library mounts this view; no report or rows are written to browser storage. */
export function SavedStudyFrequency({ study, serverStudyId }: { study: ImportedDatasetRecord; serverStudyId?:string }) {
  const [owner] = useState(activeIdentity);
  const [selected, select] = useState("");
  const [error, setError] = useState("");
  const [reopened,setReopened]=useState<FrequencyReportView|null>(null);
  const note = useId();
  const field = selected === "" ? undefined : study.fields[Number(selected)];
  const computed = useMemo(() => field ? studyFrequency(study, Number(selected)) : null, [study, field, selected]);
  if (!owner || !sameIdentity(owner, activeIdentity())) return null;
  const summary = reopened?.summary ?? computed;
  const label = reopened?.fieldLabel ?? (field?.label || (field ? "Column " + (Number(selected) + 1) : ""));
  const rows = summary ? frequencyRows(summary) : [];
  const percent = (count: number) => summary?.answered ? count / summary.answered * 100 : 0;
  function download() {
    if (!summary || !sameIdentity(owner, activeIdentity())) return;
    const csv = studyFrequencyCsv(summary, label);
    if (csv === null) return;
    let url: string | undefined;
    try {
      setError("");
      url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = "study-frequency.csv";
      document.body.append(link);
      try { link.click(); } finally { link.remove(); }
    } catch { setError("The summary couldn't be downloaded. Try again."); }
    finally { if (url) { const released = url; setTimeout(() => URL.revokeObjectURL(released), 1000); } }
  }
  return <section aria-label="Study frequency analysis">
    <h4>Analyze a field</h4>
    <label>Frequency field <select value={selected} onChange={event => { select(event.currentTarget.value); setReopened(null); setError(""); }} aria-describedby={note}>
      <option value="">Choose a field</option>
      {study.fields.map((value,index) => <option key={value.id} value={index}>{index + 1}. {value.label || "Untitled field"}</option>)}
    </select></label>
    <p id={note}>One field at a time. Counts use the full saved CSV, without weights. Percentages exclude blank responses.</p>
    {field && !summary && <p role="status">An exact summary needs a complete study of at most 50,000 rows.</p>}
    {summary && <>
      <p role="status">Total: {summary.total.toLocaleString()} · Nonblank: {summary.answered.toLocaleString()} · Blank: {summary.blank.toLocaleString()}</p>
      {!summary.distribution.available
        ? <p>{summary.distribution.message} The completeness counts are still exact.</p>
        : <>
          {summary.answered > 0 && <div className="frequency-chart" aria-hidden="true">
            {rows.map(({ kind, label: response, count }) => <div className="frequency-chart-row" key={kind + ":" + response}>
              <span className="frequency-chart-label">{response}</span>
              <span className="frequency-chart-track"><span className="frequency-chart-bar" style={{ width: percent(count) + "%" }} /></span>
              <span>{count} ({percent(count).toFixed(1)}%)</span>
            </div>)}
          </div>}
          <div className="frequency-table-scroll" role="region" aria-label="Frequency results" tabIndex={0}>
            <table aria-label={label + " frequency table"}>
              <thead><tr><th scope="col">Response</th><th scope="col">Count</th><th scope="col">Percent of nonblank</th></tr></thead>
              <tbody>{rows.map(({kind,label:response,count}) => <tr key={kind + ":" + response}>
                <th scope="row">{response}</th><td>{count}</td><td>{percent(count).toFixed(1)}%</td>
              </tr>)}<tr><th scope="row">Blank responses</th><td>{summary.blank}</td><td>Not included</td></tr></tbody>
            </table>
          </div>
          <button type="button" onClick={download}>Download frequency CSV</button>
        </>}
    </>}
    {serverStudyId && isLocalFrequencyReportMode() && <FrequencyReportControls
      key={serverStudyId} owner={owner} studyId={serverStudyId}
      selected={!reopened && computed?.distribution.available && field ? {fieldId:field.id,fieldIndex:Number(selected)} : null}
      onReopen={result=>{select(String(result.report.fieldIndex));setReopened(result);setError("");}} />}
    {error && <p role="alert">{error}</p>}
  </section>;
}
