import { useEffect, useRef, useState } from 'react';
import './studyHistory.css';

export type StudyHistoryRevision = { id:string; label:'Initial revision'; createdAt:string; rowCount:number };
export type StudyHistoryResult = { studyId:string; status:'available'|'not_recorded'; revisions:StudyHistoryRevision[] };
export type StudyHistoryLoader = (studyId:string)=>Promise<StudyHistoryResult>;
type View = {studyId:string} & ({status:'loading'}|{status:'error';message:string}|{status:'complete';value:StudyHistoryResult});

/** Read-only revision metadata; the parent provides an owner-scoped loader. */
export function StudyHistory({studyId,loadHistory}:{studyId:string;loadHistory:StudyHistoryLoader}) {
 const [view,setView]=useState<View|null>(null);
 const generation=useRef(0);
 useEffect(()=>{setView(null);return()=>{generation.current++;};},[studyId]);
 const current=view?.studyId===studyId?view:null;
 async function show() {
  const ticket=++generation.current;setView({studyId,status:'loading'});
  try {const value=await loadHistory(studyId);if(ticket===generation.current)setView({studyId,status:'complete',value});}
  catch(error) {if(ticket===generation.current)setView({studyId,status:'error',message:error instanceof Error?error.message:'Study history is unavailable.'});}
 }
 function hide(){generation.current++;setView(null);}
 return <section className="study-history" aria-label="Study history">
  <h4>Study history</h4>
  <p>Read-only revision metadata for this saved study. No study rows are loaded here.</p>
  {!current ? <button type="button" onClick={()=>void show()}>Show history</button> : <button type="button" onClick={hide}>Hide history</button>}
  {current?.status==='loading' && <p role="status">Loading study history…</p>}
  {current?.status==='error' && <p role="alert">{current.message} <button type="button" onClick={()=>void show()}>Retry history</button></p>}
  {current?.status==='complete' && (current.value.status==='not_recorded' ? <p role="status">History was not recorded for this study.</p> : <div className="study-history-scroll" role="region" aria-label="Scrollable study history" tabIndex={0}>
   <table aria-label="Study history revisions"><thead><tr><th scope="col">Revision</th><th scope="col">Saved (UTC)</th><th scope="col">Rows</th></tr></thead><tbody>
    {current.value.revisions.map(revision=><tr key={revision.id}><th scope="row">{revision.label}</th><td><time dateTime={revision.createdAt}>{revision.createdAt}</time></td><td>{revision.rowCount.toLocaleString()}</td></tr>)}
   </tbody></table>
  </div>)}
 </section>;
}
