import { useEffect, useRef, useState } from "react";
import { activeIdentity, sameIdentity, type SessionIdentity } from "../sessionAdapter/sessionAdapter";
import { frequencyReportRequest, validDefinition, validFrequencyView, type FrequencyReportView } from "./localFrequencyReports";
import { confirmFrequencyReport, type Definition } from "./reportConfirmation";

export function FrequencyReportControls({ owner, studyId, selected, onReopen }: {
  owner:SessionIdentity;
  studyId:string;
  selected:{fieldIndex:number;fieldId:string}|null;
  onReopen:(view:FrequencyReportView)=>void;
}) {
  const [reports,setReports]=useState<Definition[]>([]);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const pending=useRef<Definition|null>(null);
  const [uncertain,setUncertain]=useState(false);
  const action=useRef<AbortController|null>(null);
  useEffect(()=>()=>{action.current?.abort();action.current=null;pending.current=null;},[]);
  function current(signal:AbortSignal) {
    return !signal.aborted && sameIdentity(owner,activeIdentity());
  }
  async function run(job:(signal:AbortSignal)=>Promise<void>) {
    if(action.current||!sameIdentity(owner,activeIdentity()))return;
    const ctl=new AbortController();
    action.current=ctl;setBusy(true);setStatus("");
    try{await job(ctl.signal);}
    catch{if(current(ctl.signal))setStatus("Report service unavailable. Try again.");}
    finally{if(action.current===ctl){action.current=null;if(current(ctl.signal))setBusy(false);}}
  }
  async function load(signal:AbortSignal) {
    const response=await frequencyReportRequest(owner,"?study="+encodeURIComponent(studyId),signal);
    if(!response.ok)throw Error("Cannot read saved reports.");
    const data=await response.json();
    if(!current(signal))return;
    if(!data || !Array.isArray(data.reports) || data.reports.length>20 ||
       !data.reports.every((item:unknown)=>validDefinition(item,studyId)))throw Error("Invalid saved reports.");
    setReports(data.reports);setStatus(data.reports.length?"Saved reports loaded.":"No saved reports for this study.");
  }
  async function save(signal:AbortSignal) {
    if(!pending.current&&!selected)return;
    const earlier=!!pending.current;
    const proposed=pending.current??{studyId,id:crypto.randomUUID(),...selected!};
    pending.current=proposed;
    const state=await confirmFrequencyReport(proposed,body=>frequencyReportRequest(owner,"",signal,body),()=>current(signal));
    if(!current(signal))return;
    if(state.status==="confirmed") {
      pending.current=null;setUncertain(false);
      setReports(items=>[state.report,...items.filter(x=>x.id!==state.report.id)].slice(0,20));
      setStatus("Report saved.");
    } else if(state.status==="rejected") {
      pending.current=null;setUncertain(false);setStatus(earlier ? "Retry rejected. The earlier save could not be confirmed." : "Report was not saved.");
    } else if(state.status==="unconfirmed") {
      setUncertain(true);setStatus("Save not confirmed. Retry the same report without creating another.");
    }
  }
  async function reopen(definition:Definition,signal:AbortSignal) {
    const response=await frequencyReportRequest(owner,"?id="+encodeURIComponent(definition.id)+"&view=1",signal);
    if(response.status===409 && current(signal)) {setStatus("The source study changed. The report was not opened.");return;}
    if(!response.ok)throw Error("Cannot open report.");
    const result:unknown=await response.json();
    if(!current(signal))return;
    if(!validFrequencyView(result,definition))throw Error("Invalid report result.");
    onReopen(result);setStatus("Saved report reopened.");
  }
  if(!sameIdentity(owner,activeIdentity()))return null;
  return <section aria-label="Frequency reports" aria-busy={busy}>
    <h5>Save or reopen a frequency report</h5>
    <button type="button" disabled={busy||(!uncertain&&!selected)} onClick={()=>void run(save)}>
      {uncertain?"Retry same report":"Save frequency report"}
    </button>{" "}
    <button type="button" disabled={busy} onClick={()=>void run(load)}>Load saved frequency reports</button>
    {reports.length>0 && <ul>{reports.map((report,index)=><li key={report.id}>
      <button type="button" disabled={busy} onClick={()=>void run(signal=>reopen(report,signal))}>
        Reopen report {index+1} (column {report.fieldIndex+1})
      </button>
    </li>)}</ul>}
    {status && <p role="status">{status}</p>}
  </section>;
}
