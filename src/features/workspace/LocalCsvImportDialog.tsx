import { DirectCsvPreviewPanel, isDirectCsvPreviewMode } from "../sessionAdapter/DirectCsvPreviewPanel";
import { directCsvLimit } from "../../../shared/durableCsv/directStorageTus";
import { isLocalResumableMode } from "../sessionAdapter/sessionAdapter";
import { cancelResumableLocal } from "../serverStudyLibrary/serverStudyLibrary";
import { SaveConfirmationPending } from "../serverStudyLibrary/serverStudyLibrary";
import { checkLocalStudyDuplicate, type LocalDuplicateResult } from "../data/localStudyDuplicate";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ImportedDatasetRecord } from "../../../shared/types/dashboard";
import { useModalAccessibility } from "../builder/hooks/useModalAccessibility";
import { runLocalCsvImport, runLocalSavImport, type LocalCsvProgress } from "../data/localCsvImportJob";
import { runResumableCsvPreview } from "../data/resumableCsvPreviewJob";
import type { ResumableCsvPreview } from "../data/resumableCsvPreview";
import "../significance-review/comparison-review.css";

export function LocalCsvImportDialog({ onAdd, onSaveResumable, onSaveDirectCsv, onClose, studies = [], onShowExisting, initialDataset, importNotice, serverMode = false }: {
  onAdd: (dataset: ImportedDatasetRecord, sourceFile?: File, saveKey?: string) => Promise<boolean>;
  onSaveDirectCsv?: () => void;
  onSaveResumable?: (file: File) => Promise<boolean>;
  serverMode?: boolean;
  onClose: () => void;
  studies?: readonly ImportedDatasetRecord[];
  onShowExisting?: (id: string) => boolean;
  initialDataset?: ImportedDatasetRecord;
  importNotice?: string;
}) {
  const sourceFile = useRef<File | null>(null);
  const saveRequestKey = useRef<string | null>(null);
  const modal = useRef<HTMLElement | null>(null);
  const warning = useRef<HTMLElement | null>(null);
  const owner = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const adding = useRef(false), actionFocus = useRef<HTMLElement | null>(null), parsedPanel = useRef<HTMLElement | null>(null), fileInput = useRef<HTMLInputElement | null>(null), restoreFile = useRef(false);
  const [directFile,setDirectFile]=useState<File|null>(null);
  const [directBusy,setDirectBusy]=useState(false);
  const directMode=serverMode&&!initialDataset&&isDirectCsvPreviewMode();
  const [format, setFormat] = useState<"csv" | "sav">("csv");
  const [duplicate, setDuplicate] = useState<LocalDuplicateResult | null>(()=>initialDataset?checkLocalStudyDuplicate(initialDataset,studies):null);
  const [dataset, setDataset] = useState<ImportedDatasetRecord | null>(initialDataset ?? null);
  const [preview, setPreview] = useState<ResumableCsvPreview | null>(null);
  const [progress, setProgress] = useState<LocalCsvProgress | null>(null);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  useEffect(() => { const progress = (event: Event) => setUploadedBytes((event as CustomEvent<number>).detail); window.addEventListener("ecofocus-local-upload-progress",progress); return () => window.removeEventListener("ecofocus-local-upload-progress",progress); }, []);
  const [added, setAdded] = useState<"saved" | "pending" | "reused" | null>(null);
  const busy = progress !== null;
  const hasWork = busy || ((!!dataset || !!preview || !!directFile) && !added);
  const cancelImport = useRef<HTMLButtonElement | null>(null);
  const departingCancel = useRef<HTMLButtonElement | null>(null);
  const bindCancelImport = useCallback((node: HTMLButtonElement | null) => {
    if (!node && cancelImport.current === document.activeElement) departingCancel.current = cancelImport.current;
    cancelImport.current = node;
  }, []);
  useLayoutEffect(() => {
    const departing = departingCancel.current;
    if (!busy && departing) {
      departingCancel.current = null;
      if (!departing.isConnected && (!document.activeElement || document.activeElement === document.body)) {
        (dataset || preview ? parsedPanel.current : fileInput.current)?.focus();
      }
    }
    if (restoreFile.current && !dataset && !preview) { restoreFile.current = false; if (!document.activeElement || document.activeElement === document.body) fileInput.current?.focus(); }
    const previous = actionFocus.current;
    if (!previous || saving || (!duplicate && !added && !error)) return;
    actionFocus.current = null;
    if (!previous.isConnected && (!document.activeElement || document.activeElement === document.body)) parsedPanel.current?.focus();
  });
  function requestClose() { if (saving || directBusy || adding.current) return; if (hasWork) setClosing(true); else onClose(); }
  useModalAccessibility(modal, requestClose);
  useEffect(() => { alive.current = true; return () => { alive.current = false; owner.current?.abort(); }; }, []);
  useEffect(() => { if (closing) warning.current?.focus(); }, [closing]);
  useEffect(() => {
    if (!hasWork && !saving) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [hasWork, saving]);
  async function read(file: File | undefined) {
    if (!file || saving || directBusy || adding.current || directFile) return;
    if (directMode && file.size>64*1024) {
      const title=file.name.replace(/\.csv$/i,"").trim();
      if(!/\.csv$/i.test(file.name)||!title||title.length>200||file.size>directCsvLimit){setError("Choose a CSV up to 10 MiB with a valid file name.");return;}
      owner.current?.abort(); setProgress(null);setDataset(null);setPreview(null);setError("");setDuplicate(null);setAdded(null);
      setDirectFile(file);return;
    }
    if (serverMode && (!file.name.toLowerCase().endsWith(".csv") || file.size < 1 || file.size > (isLocalResumableMode() ? 512 : 64) * 1024)) { setError(`Choose a CSV of at most ${isLocalResumableMode() ? 512 : 64} KiB.`); return; }
    sourceFile.current = file; saveRequestKey.current = null; setPendingSave(false);
    owner.current?.abort();
    const controller = new AbortController(); owner.current = controller;
    setDataset(null); setPreview(null); setDuplicate(null); setAdded(null); setClosing(false); setError(""); setProgress({ phase: "reading" });
    try {
      if (serverMode && isLocalResumableMode() && file.size > 64*1024) {
        setProgress({phase:"parsing"});
        const sampled=await runResumableCsvPreview(file,controller.signal);
        if (alive.current && owner.current === controller && !controller.signal.aborted) setPreview(sampled);
        return;
      }
      const parsed = await (format === "sav" ? runLocalSavImport : runLocalCsvImport)(file, { signal: controller.signal, boundedCsv: serverMode, onProgress: next => {
        if (alive.current && owner.current === controller && !controller.signal.aborted) setProgress(next);
      } });
      if (alive.current && owner.current === controller && !controller.signal.aborted) setDataset(parsed);
    } catch (failure) {
      if (alive.current && owner.current === controller && !controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Local import failed. Keep the source file.");
    } finally { if (alive.current && owner.current === controller) setProgress(null); }
  }
  async function add(separate = false, control?: HTMLElement) {
    if ((!dataset && !preview) || busy || saving || added || adding.current) return;
    adding.current = true;
    actionFocus.current = control && document.activeElement === control ? control : null;
    setSaving(true); setError("");
    try {
      if (preview) {
        if (!sourceFile.current || !onSaveResumable || !serverMode || !isLocalResumableMode()) throw new Error("Choose the source CSV again.");
        const saved=await onSaveResumable(sourceFile.current);
        if (alive.current) setAdded(saved ? "saved" : "pending");
        return;
      }
      if (!dataset) throw new Error("Choose the source CSV again.");
      if (!separate) {
        const checked = checkLocalStudyDuplicate(dataset, studies);
        if (checked.status !== "no_match") { setDuplicate(checked); return; }
      }
      if (serverMode && !saveRequestKey.current) saveRequestKey.current = crypto.randomUUID();
      const saved = serverMode ? await onAdd(dataset, sourceFile.current ?? undefined, saveRequestKey.current ?? undefined) : await onAdd(dataset);
      if (alive.current) { if (saved) setPendingSave(false); setAdded(saved ? "saved" : "pending"); }
    } catch (failure) {
      if (alive.current) { if (serverMode && failure instanceof SaveConfirmationPending) setPendingSave(true); setError(failure instanceof Error ? failure.message : "The study could not be added."); }
    } finally { adding.current = false; if (alive.current) setSaving(false); }
  }
  function showExisting(control?: HTMLElement) {
    if (!dataset || duplicate?.status !== "match" || saving || adding.current || !onShowExisting) return;
    actionFocus.current = control && document.activeElement === control ? control : null;
    const fresh = checkLocalStudyDuplicate(dataset, studies);
    if (fresh.status !== "match" || fresh.study.id !== duplicate.study.id || fresh.study.importedAt !== duplicate.study.importedAt) {
      setDuplicate(null); setError("That existing copy changed or is no longer available. Review the import again before choosing a study."); return;
    }
    try {
      if (onShowExisting(fresh.study.id)) setAdded("reused");
      else { setDuplicate(null); setError("The existing study is no longer available. The parsed import was retained."); }
    } catch { setError("The existing study could not be shown. The parsed import was retained."); }
  }
  return createPortal(<div className="comparison-review-backdrop"><section ref={modal} role="dialog" aria-modal="true" aria-labelledby="local-csv-title" tabIndex={-1} className="comparison-review-dialog" data-canvas-keyboard-scope="controls">
    <header><div><small>{serverMode ? "STUDY LIBRARY" : "LOCAL STUDY"}</small><h2 id="local-csv-title">{serverMode ? "Import CSV" : initialDataset ? "Review the imported study" : format === "sav" ? "Import SPSS in this browser" : "Import a CSV in this browser"}</h2><p>{serverMode && (directMode || isLocalResumableMode()) ? "Choose a file to save it to your study library." : "Read and review the complete study before adding it to your workspace."}</p></div><button onClick={requestClose} disabled={saving || directBusy}>Close local import</button></header>
    <div className="comparison-review-scroll">
      {serverMode ? <p>Your CSV and study are saved to the signed-in account’s study library. This experiment supports CSV files up to {directMode ? "10 MiB" : isLocalResumableMode() ? "512 KiB" : "64 KiB"}.{isLocalResumableMode() && " After an interruption or reload, reselect the same original CSV, review its preview, then choose Save study to resume. The file is checked before uploading continues; selecting it alone does not upload."}</p> : initialDataset ? <p>This file was read through Import data before this local-copy review. The configured import route may already have contacted a storage service. This review only avoids adding another browser-local study; it does not remove uploaded files.{importNotice ? ` Storage note: ${importNotice}` : ""}</p> : <p>No file is uploaded by this import. The study uses this browser's workspace storage; it will not be available on another device. Keep the original file and download workspace backups.</p>}
      {!initialDataset && !serverMode && <p>CSV or supported SPSS SAV up to 16 MiB, 1 million rows, 5,000 fields and 2 million cells. Very long field names can exceed the expanded-data limit even in a small file. Workspace storage can fill before these limits. Excel and the configured upload routes remain available through Import data. Local SPSS parsing uses supported SAV encodings; review parser notes and field metadata before adding.</p>}
      {!serverMode && !initialDataset && !added && <label>Local file format<select disabled={busy || saving || !!dataset} value={format} onChange={event => { if (busy || saving || dataset) return; const next = event.target.value; if (next !== "csv" && next !== "sav") return; setFormat(next); setError(""); if (fileInput.current) fileInput.current.value = ""; }}><option value="csv">CSV (.csv)</option><option value="sav">SPSS (.sav)</option></select></label>}
      {!initialDataset && !added && !directFile && <label>{format === "sav" ? "SPSS file" : "CSV file"}<input ref={fileInput} type="file" accept={format === "sav" ? ".sav" : ".csv,text/csv"} disabled={busy || saving || !!dataset || !!preview} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void read(file); }} /></label>}
      {directFile && <DirectCsvPreviewPanel selectedFile={directFile} onBusyChange={setDirectBusy}
        onSaved={()=>{setAdded("saved");onSaveDirectCsv?.();}} />}
      {busy && <div role="status"><p>{progress.phase === "reading" ? "Reading the local file…" : progress.phase === "parsing" ? "Reading fields and responses…" : `Receiving ${progress.received.toLocaleString()} of ${progress.total.toLocaleString()} rows…`}</p>
        {progress.phase === "receiving" && <progress aria-label="Rows received" value={progress.received} max={progress.total} />}
        <button ref={bindCancelImport} onClick={() => { owner.current?.abort(); setProgress(null); setError("Import canceled. No study was added."); }}>Cancel import</button></div>}
      {saving && isLocalResumableMode() && sourceFile.current && sourceFile.current.size > 64 * 1024 && <p role="status">Server confirmed {uploadedBytes.toLocaleString()} of {sourceFile.current.size.toLocaleString()} bytes.</p>}
      {error && <p role="alert">{error}</p>}
      {serverMode && isLocalResumableMode() && !busy && !saving && <button type="button" onClick={() => { void cancelResumableLocal().then(canceled => setError(canceled ? "Interrupted upload canceled." : "Upload reference cleared. Check the original account’s library; its upload could not be canceled here."), () => setError("Upload could not be canceled.")); }}>Cancel interrupted upload</button>}
      {preview && <section ref={parsedPanel} tabIndex={-1} aria-label="Parsed study"><h3>{preview.title}</h3>
        <p>{preview.rowCount.toLocaleString()} total rows · {preview.headers.length.toLocaleString()} fields</p>
        <p>Preview: {preview.sampleRows.length.toLocaleString()} of {preview.rowCount.toLocaleString()} rows{preview.headers.length>8 ? "; first 8 fields shown" : ""}. Saving uploads and validates the entire file.</p>
        {preview.sampleRows.length ? <table aria-label="CSV preview"><thead><tr>{preview.headers.slice(0,8).map((header,index)=><th key={index}>{header}</th>)}</tr></thead><tbody>{preview.sampleRows.map((row,index)=><tr key={index}>{preview.headers.slice(0,8).map((_,column)=><td key={column}>{row[column] ?? ""}</td>)}</tr>)}</tbody></table> : <p>No rows fit the preview size limit. The complete file can still be saved.</p>}
        {!added && <><button aria-disabled={saving} onClick={event=>void add(false,event.currentTarget)}>{saving ? "Saving study." : "Save study"}</button><button disabled={saving} onClick={event=>{if(adding.current)return;restoreFile.current=document.activeElement===event.currentTarget;setPreview(null);setError("");}}>Discard preview and choose another file</button></>}
      </section>}
      {dataset && <section ref={parsedPanel} tabIndex={-1} aria-label="Parsed study"><h3>{dataset.title}</h3><p>{dataset.rowCount.toLocaleString()} rows · {dataset.fieldCount.toLocaleString()} fields</p><p>Fields: {dataset.fields.slice(0, 8).map(field => field.label).join(", ")}{dataset.fields.length > 8 ? ", …" : ""}</p>
        {[...dataset.notes, ...(dataset.importMetadata?.parserNotes ?? [])].length > 0 && <details><summary>Parser notes</summary><ul>{[...new Set([...dataset.notes, ...(dataset.importMetadata?.parserNotes ?? [])])].map((note, index) => <li key={index}>{note}</li>)}</ul></details>}
        {!added && <>
          {duplicate && duplicate.status !== "no_match" ? <section aria-label="Existing-copy review"><h4>{duplicate.status === "match" ? "An identical local study is already in this workspace" : "The existing-copy check could not finish"}</h4>
            {duplicate.status === "match" ? <p>{duplicate.study.title} — {duplicate.study.rowCount.toLocaleString()} rows, {duplicate.study.fieldCount.toLocaleString()} fields. Imported {duplicate.study.importedAt}. The complete rows, field metadata, title and file name matched at the last check. Existing reports and study IDs will stay as they are.</p> : <p>{duplicate.reason}</p>}
            {duplicate.status === "match" && onShowExisting && <button disabled={saving} onClick={event => showExisting(event.currentTarget)}>Show existing study</button>}
            <button aria-disabled={saving} onClick={event => void add(true, event.currentTarget)}>{saving ? "Saving separate study." : "Import as a separate study"}</button>
            <p>Nothing was added by this check. Choosing a separate study keeps both copies and uses additional browser storage. Keep a separate study for a distinct wave or source, even when its values match.</p>
          </section> : <button aria-disabled={saving} onClick={event => void add(false, event.currentTarget)}>{saving ? "Saving study." : serverMode ? (pendingSave ? "Retry save" : "Save study") : "Add study to workspace"}</button>}
          {!initialDataset && <button disabled={saving || pendingSave} onClick={event => { if (adding.current) return; restoreFile.current = document.activeElement === event.currentTarget; setDataset(null); setDuplicate(null); setError(""); }}>Discard preview and choose another file</button>}
        </>}
      </section>}
      {added && <p role={added === "pending" ? "alert" : "status"}>{added === "reused" ? "The existing study was selected. No additional study was added or saved." : added === "saved" ? (serverMode ? "The study was saved to your study library." : "The complete study was added and saved in this browser.") : "The complete study was added, but workspace saving failed. It remains pending in this session. Close this dialog and use the workspace save recovery controls before leaving or reloading."}</p>}
      {closing && <section ref={warning} tabIndex={-1} role="alert" aria-label="Discard local import"><h3>Discard this local import?</h3><p>{directFile ? "If you started saving, check your Study Library before importing again. Closing discards this tab’s resume reference." : pendingSave ? "The save may already have completed. After closing, check recent saves in the study library. Re-importing before checking could create a duplicate." : "No study will be added. Keep the original source file to try again."}</p><button onClick={() => { setClosing(false); modal.current?.focus(); }}>Keep reviewing import</button> <button onClick={() => { owner.current?.abort(); onClose(); }}>Discard import and close</button></section>}
    </div>
  </section></div>, document.body);
}
