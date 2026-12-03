import { DirectCsvPreviewPanel, isDirectCsvPreviewMode } from "../sessionAdapter/DirectCsvPreviewPanel";
import { useEffect, useRef, useState } from "react";
import { checkBatchedCopy, crossTabServerStudy, isPagedStudy, listServerStudiesPage, loadStudyHistory, openServerStudy, recoverBatchedFinalize, recoverServerSave, restoreBatchedCopy, summarizeServerStudy, type ColumnSummary, type OpenedStudy } from "./serverStudyLibrary";
import { CrossTabPanel } from "./CrossTabPanel";
import { RestoreBatchedCopy } from "./RestoreBatchedCopy";
import { StudyLibraryDiscovery } from "./StudyLibraryDiscovery";
import { StudyHistory } from "./StudyHistory";
import { SavedStudyFrequency } from "./SavedStudyFrequency";
import { isLocalFrequencyReportMode } from "./localFrequencyReports";
import { isLocalResumableMode } from "../sessionAdapter/sessionAdapter";
import { hasExpiredRecoveryNotice, forgetPendingSave, pendingSaveHandles } from "./pendingSaveRecovery";
import { pendingBatchedFinalize } from "./batchedFinalizeRecovery";
import { hasExpiredBatchedCopyNotice, pendingBatchedCopy } from "./pendingBatchedCopy";
import "./frequencyChart.css";

const frequencyUnavailable = {
  label_limit: "A value exceeds 256 UTF-8 bytes.",
  cardinality_limit: "There are more than 512 distinct values.",
  distinct_bytes_limit: "Distinct values exceed the 64 KiB label budget.",
  response_limit: "The frequency response exceeds the 16 KiB limit.",
  processing_error: "The exact frequencies could not be processed.",
} as const;

export function ServerStudyLibrary({ refresh }: { refresh: number }) {
  const [listRevision, setListRevision] = useState(0);
  const [opened, setOpened] = useState<OpenedStudy | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const generation = useRef(0);
  const pageStatus = useRef<HTMLParagraphElement>(null);
  const focusPage = useRef(false);
  const summaryGeneration = useRef(0), currentStudy = useRef<string | null>(null);
  const [column, setColumn] = useState("");
  const [summary, setSummary] = useState<{state:"loading"} | {state:"error";message:string} | {state:"complete";value:ColumnSummary} | null>(null);
  const [message, setMessage] = useState("");
  const [pendingCount, setPendingCount] = useState(() => pendingSaveHandles().length);
  const [pendingBatch, setPendingBatch] = useState(() => !!pendingBatchedFinalize());
  const [pendingCopy, setPendingCopy] = useState(() => !!pendingBatchedCopy());
  const [expiredCopyNotice] = useState(() => hasExpiredBatchedCopyNotice());
  const [expiredNotice] = useState(() => hasExpiredRecoveryNotice());
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    const expired=()=>{setPendingCopy(false);setMessage('The copy recovery window expired. Check the library before starting another copy.');};
    window.addEventListener('ecofocus-copy-recovery-expired',expired);
    return () => window.removeEventListener('ecofocus-copy-recovery-expired',expired);
  }, []);
  useEffect(() => {
    generation.current++; focusPage.current = false;
    summaryGeneration.current++; currentStudy.current=null; setColumn(""); setSummary(null);
    setOpened(null); setPageLoading(false); setMessage(expiredCopyNotice ? "The copy recovery window expired. Check the library before starting another copy." : expiredNotice ? "A save recovery window expired. Check your library before re-importing the file." : ""); setPendingCount(pendingSaveHandles().length); setPendingBatch(!!pendingBatchedFinalize()); setPendingCopy(!!pendingBatchedCopy());
    return () => { generation.current++; summaryGeneration.current++; };
  }, [refresh]);
  useEffect(() => {
    if (opened && isPagedStudy(opened) && focusPage.current) {
      focusPage.current = false;
      pageStatus.current?.focus();
    }
  }, [opened]);
  async function open(id: string, page = 0, restorePageFocus = false) {
    const current=++generation.current;
    focusPage.current = restorePageFocus;
    const samePageStudy=restorePageFocus && currentStudy.current===id && opened && isPagedStudy(opened) && opened.id===id;
    if(currentStudy.current!==id) {currentStudy.current=id; summaryGeneration.current++; setColumn(""); setSummary(null);}
    setRecovering(false);
    if (!samePageStudy) setOpened(null);
    setPageLoading(true); setMessage("Opening study…");
    try { const result = await openServerStudy(id,page); if(current===generation.current) {setOpened(result); setPageLoading(false); setMessage("");} }
    catch (error) { if(current===generation.current) { focusPage.current = false; setOpened(null); setPageLoading(false); setMessage(error instanceof Error ? error.message : "Unable to open study."); } }
  }
  async function recover() {
    if (recovering) return;
    setPageLoading(false);
    currentStudy.current=null; summaryGeneration.current++; setColumn(""); setSummary(null);
    setRecovering(true); setMessage("Checking recent saves…"); setOpened(null);
    const current=++generation.current;
    let recovered = 0, missing = 0, lastStudy: OpenedStudy | null = null, lastStudyId: string | null = null;
    const confirmed: string[] = [];
    try {
      for (const handle of pendingSaveHandles()) {
        const id = await recoverServerSave(handle.key);
        if (!id) { missing++; continue; }
        lastStudy = await openServerStudy(id); lastStudyId=id;
        confirmed.push(handle.key); recovered++;
      }
      if(current!==generation.current) return;
      for (const key of confirmed) forgetPendingSave(key);
      currentStudy.current=lastStudyId;
      setOpened(lastStudy); setListRevision(value=>value+1);
      setPendingCount(pendingSaveHandles().length);
      setMessage(recovered ? (missing ? "A saved study was recovered. Another save was not recovered; it may still complete." : "Your saved study was recovered.") : "The save was not recovered. It may still complete. Check your library before re-importing or reselecting the file.");
    } catch { if(current===generation.current) setMessage("Recent saves could not be checked. Try again before re-importing."); }
    finally { if(current===generation.current) setRecovering(false); }
  }
  async function selectColumn(value:string, id:string, total:number) {
    const current=++summaryGeneration.current;
    setColumn(value); setSummary(null);
    if(value==='') return;
    setSummary({state:'loading'});
    try {
      const result=await summarizeServerStudy(id,Number(value),total);
      if(current===summaryGeneration.current && currentStudy.current===id) setSummary({state:'complete',value:result});
    } catch(error) {
      if(current===summaryGeneration.current && currentStudy.current===id) setSummary({state:'error',message:error instanceof Error?error.message:'Summary unavailable.'});
    }
  }
  function refreshCopiedStudies() { setListRevision(value=>value+1); }
  async function recoverBatch() {
    if (recovering) return;
    setPageLoading(false);
    currentStudy.current=null; summaryGeneration.current++; setColumn(""); setSummary(null);
    setRecovering(true); setMessage("Checking the pending batched save…"); setOpened(null);
    const current=++generation.current;
    try {
      const id=await recoverBatchedFinalize();
      if(current!==generation.current) return;
      setListRevision(value=>value+1); setPendingBatch(!!pendingBatchedFinalize());
      setMessage(id ? "Your saved study was recovered. Open it from the library." : "The save was not recovered. It may still complete. Check your library before re-importing or reselecting the file.");
    } catch {
      if(current===generation.current) { setPendingBatch(!!pendingBatchedFinalize()); setMessage("The pending save could not be checked. Try again before re-importing."); }
    } finally { if(current===generation.current) setRecovering(false); }
  }
  async function checkCopy() {
    if(recovering) return;
    setRecovering(true); setPageLoading(false); setOpened(null); currentStudy.current=null;
    summaryGeneration.current++; setColumn(''); setSummary(null); setMessage('Checking the pending copy…');
    const current=++generation.current;
    try {
      const id=await checkBatchedCopy();
      if(current!==generation.current) return;
      setPendingCopy(!!pendingBatchedCopy());
      if(!id) { setMessage('The copy is not yet confirmed. It may still complete; check again before starting another copy.'); return; }
      setMessage('Your copy was confirmed. Open it from the library.');
      setListRevision(value=>value+1);
    } catch {if(current===generation.current) {setPendingCopy(!!pendingBatchedCopy());setMessage('The copy could not be checked. Try again before starting another copy.');}}
    finally {if(current===generation.current) setRecovering(false);}
  }
  return <section aria-label="Saved study library">
    {message && <p role="status">{message}</p>}
    {pendingCount > 0 && <p>A recent save has not been confirmed. <button type="button" disabled={recovering} onClick={() => void recover()}>Check recent saves</button></p>}
    {pendingBatch && <p>A batched save has not been confirmed. <button type="button" disabled={recovering} onClick={() => void recoverBatch()}>Check pending batched save</button></p>}
    {isLocalResumableMode() && pendingCopy && <p>A copy has not been confirmed. <button type="button" disabled={recovering} onClick={() => void checkCopy()}>Check copy</button></p>}
    <StudyLibraryDiscovery loadPage={listServerStudiesPage} refresh={`${refresh}:${listRevision}`} onOpen={id => void open(id)} />
    {isDirectCsvPreviewMode() && <DirectCsvPreviewPanel key={refresh} libraryOnly />}
    {opened && <section aria-label="Opened study" aria-busy={pageLoading}><h3>{opened.title}</h3>{isPagedStudy(opened) ? <>
      <p>{opened.rowCount} rows · {opened.headers.length} fields</p>
      <p ref={pageStatus} tabIndex={-1}>Rows {opened.start+1}–{opened.start+opened.rows.length} · Page {opened.page+1} of {opened.pageCount}</p>
      <div className="study-table-scroll" role="region" aria-label="Scrollable study rows" tabIndex={0}><table aria-label="Study rows"><thead><tr>{opened.headers.map((header,index) => <th key={index}>{header}</th>)}</tr></thead>
        <tbody>{opened.rows.map((row,index) => <tr key={index}>{opened.headers.map((_,column) => <td key={column}>{row[column] ?? ""}</td>)}</tr>)}</tbody></table></div>
      <button type="button" disabled={pageLoading || opened.page===0} onClick={() => void open(opened.id,opened.page-1,true)}>Previous page</button>{" "}
      <button type="button" disabled={pageLoading || opened.page+1===opened.pageCount} onClick={() => void open(opened.id,opened.page+1,true)}>Next page</button>
      <section aria-label="Column summary"><h4>Full-study column summary</h4>
        <label>Choose a column <select value={column} onChange={event=>void selectColumn(event.target.value,opened.id,opened.rowCount)} aria-describedby="column-summary-guidance"><option value="">Select a column</option>{opened.headers.map((header,index)=><option value={index} key={index}>Column {index+1}: {header || "(blank header)"}</option>)}</select></label>
        <p id="column-summary-guidance">Choose the source column by position and header. Counts cover the entire saved study, not just the current page.</p>
        <p>Blank means empty after trimming whitespace, including missing trailing cells. Entirely blank records are excluded at import.</p>
        {!summary && <p>Choose a column to see counts for the entire study.</p>}
        {summary?.state==='loading' && <p role="status">Calculating full-study counts…</p>}
        {summary?.state==='error' && <p role="alert">{summary.message}</p>}
        <p className="summary-announcement" role="status" aria-atomic="true">{summary?.state==='complete' ? `Full-study summary updated. ${summary.value.populated.toLocaleString()} nonblank and ${summary.value.blank.toLocaleString()} blank responses.` : ''}</p>
        {summary?.state==='complete' && <><p>Total: {summary.value.total.toLocaleString()} · Populated: {summary.value.populated.toLocaleString()} · Blank: {summary.value.blank.toLocaleString()}</p>
          {summary.value.frequencies.status==='unavailable' ? <p role="status">Frequencies unavailable: {frequencyUnavailable[summary.value.frequencies.reason]} Completeness counts remain available.</p> : <>
            <h5>Full-study frequencies</h5><p>Percent of nonblank responses (denominator: {summary.value.populated.toLocaleString()}); blank responses are excluded. The table shows up to the ten most frequent values. Other (remaining values) combines all values outside those shown, even if a displayed value has the same name. Ties use ascending UTF-8 byte order.</p>
            {!summary.value.populated && <p>No nonblank responses.</p>}
            {summary.value.populated > 0 && <div className="frequency-chart" aria-hidden="true" data-testid="frequency-chart">
              {[...summary.value.frequencies.entries, {label: "Other (remaining values)", count: summary.value.frequencies.other}].map((entry, index) => <div className="frequency-chart-row" key={index}>
                <span className="frequency-chart-label">{entry.label}</span>
                <span className="frequency-chart-track"><span className="frequency-chart-bar" style={{width: `${entry.count * 100 / summary.value.populated}%`}} /></span>
                <span>{entry.count.toLocaleString()} ({(entry.count * 100 / summary.value.populated).toFixed(1)}%)</span>
              </div>)}
            </div>}
            <div className="frequency-table-scroll" role="region" aria-label="Scrollable full-study frequencies" tabIndex={0}><table aria-label="Full-study frequencies"><thead><tr><th>Value</th><th>Count</th><th>Percent of nonblank</th></tr></thead><tbody>
              {summary.value.frequencies.entries.map(entry=><tr key={entry.label}><td>{entry.label}</td><td>{entry.count.toLocaleString()}</td><td>{summary.value.populated ? `${(entry.count*100/summary.value.populated).toFixed(1)}%` : '—'}</td></tr>)}
              <tr><td>Other (remaining values)</td><td>{summary.value.frequencies.other.toLocaleString()}</td><td>{summary.value.populated ? `${(summary.value.frequencies.other*100/summary.value.populated).toFixed(1)}%` : '—'}</td></tr>
            </tbody></table></div><p>Percentages are rounded to one decimal place. Blank responses: {summary.value.blank.toLocaleString()}.</p>
          </>}
        </>}
      </section>
      <CrossTabPanel key={opened.id} studyId={opened.id} headers={opened.headers} total={opened.rowCount} load={crossTabServerStudy} />
      {isLocalResumableMode() && <StudyHistory key={opened.id} studyId={opened.id} loadHistory={loadStudyHistory} />}
      {isLocalResumableMode() && <RestoreBatchedCopy key={opened.id} studyId={opened.id} studyTitle={opened.title} copy={restoreBatchedCopy} onCopied={() => void refreshCopiedStudies()} onSettled={() => setPendingCopy(!!pendingBatchedCopy())} pendingExisting={pendingCopy} />}
      </> : <><p>{opened.rowCount} rows · {opened.fieldCount} fields</p>
      <table><thead><tr>{opened.fields.map(field => <th key={field.id}>{field.label}</th>)}</tr></thead>
        <tbody>{opened.rows.map((row, index) => <tr key={index}>{opened.fields.map(field => <td key={field.id}>{row[field.sourceColumn]}</td>)}</tr>)}</tbody></table>
      {opened.fileType === "csv" && <SavedStudyFrequency key={currentStudy.current ?? opened.id} study={opened} serverStudyId={currentStudy.current??undefined} />}
      </>}
      <p>{isPagedStudy(opened) ? 'Only the column summary is available; other analysis and report saving are not connected.' : opened.fileType === 'csv' && isLocalFrequencyReportMode() ? 'Frequency reports are available in this local test. Full report authoring is not connected.' : 'Report saving is not connected to this study yet.'}</p>
    </section>}
  </section>;
}
