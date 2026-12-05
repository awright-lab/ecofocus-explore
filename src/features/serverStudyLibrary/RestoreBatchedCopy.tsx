import { useLayoutEffect, useRef, useState } from 'react';
import './restoreBatchedCopy.css';

export type RestoreBatchedCopyAction = (sourceId: string, title: string, operationKey: string) => Promise<{id:string}>;
type Attempt = { sourceId:string; title:string; key:string };
type View = { sourceId:string } & (
  | { stage:'closed' }
  | { stage:'editing'; title:string; error?:string }
  | { stage:'saving'; attempt:Attempt }
  | { stage:'uncertain'; attempt:Attempt; message:string }
  | { stage:'done'; id:string }
);

/** One explicitly confirmed copy at a time. Retry reuses its exact operation key. */
export function RestoreBatchedCopy({studyId, studyTitle, copy, onCopied, onSettled, pendingExisting=false}: {
  studyId:string; studyTitle:string; copy:RestoreBatchedCopyAction; onCopied?:(id:string)=>void; onSettled?:()=>void; pendingExisting?:boolean;
}) {
  const [view,setView]=useState<View>({sourceId:studyId,stage:'closed'});
  const generation=useRef(0), busy=useRef(false);
  useLayoutEffect(()=>{busy.current=false;setView({sourceId:studyId,stage:'closed'});return()=>{generation.current++;};},[studyId]);
  const current:View = view.sourceId===studyId ? view : {sourceId:studyId,stage:'closed'};
  const defaultTitle = `${studyTitle.slice(0,184)} (restored copy)`.slice(0,200);
  function begin() { if(busy.current || pendingExisting)return; setView({sourceId:studyId,stage:'editing',title:defaultTitle}); }
  async function run(attempt:Attempt) {
    if(busy.current)return;
    busy.current=true; const ticket=++generation.current;
    setView({sourceId:attempt.sourceId,stage:'saving',attempt});
    try {
      const result=await copy(attempt.sourceId,attempt.title,attempt.key);
      if(ticket!==generation.current)return;
      setView({sourceId:attempt.sourceId,stage:'done',id:result.id});
      try { onCopied?.(result.id); } catch { /* The confirmed copy remains available in the library. */ }
    } catch (error) {
      if(ticket===generation.current)setView({sourceId:attempt.sourceId,stage:'uncertain',attempt,message:error instanceof Error ? error.message : 'The copy request failed.'});
    } finally { if(ticket===generation.current){busy.current=false;onSettled?.();} }
  }
  function confirm(title:string) {
    if(busy.current || pendingExisting)return;
    const normalized=title.trim();
    if(!normalized || normalized.length>200) {setView({sourceId:studyId,stage:'editing',title,error:'Enter a name of 1–200 characters.'});return;}
    let key:string;
    try {key=crypto.randomUUID();} catch {setView({sourceId:studyId,stage:'editing',title,error:'A secure copy request could not be started.'});return;}
    void run({sourceId:studyId,title:normalized,key});
  }
  return <section className="restore-batched-copy" aria-label="Restore study as copy">
    {current.stage==='closed' && <><button type="button" onClick={begin} disabled={pendingExisting}>Restore as copy</button>{pendingExisting && <p>Check the pending copy before starting another.</p>}</>}
    {current.stage==='editing' && <>
      <p>Create a separate copy of this saved study. The original remains unchanged. Reports and drafts are not copied.</p>
      <label>Name for restored copy <input maxLength={200} value={current.title} onChange={event=>setView({sourceId:studyId,stage:'editing',title:event.target.value})}/></label>
      {current.error && <p role="alert">{current.error}</p>}
      <div className="restore-batched-copy-actions"><button type="button" disabled={pendingExisting} onClick={()=>confirm(current.title)}>Create restored copy</button><button type="button" onClick={()=>setView({sourceId:studyId,stage:'closed'})}>Cancel</button></div>
    </>}
    {current.stage==='saving' && <p role="status">Creating the restored copy…</p>}
    {current.stage==='uncertain' && <><p role="alert">{current.message} The copy could not be confirmed and may already exist. Retry the same request to check before starting another copy.</p><div className="restore-batched-copy-actions"><button type="button" onClick={()=>void run(current.attempt)}>Retry same copy</button><button type="button" onClick={()=>setView({sourceId:studyId,stage:'closed'})}>Stop retrying</button></div></>}
    {current.stage==='done' && <><p role="status">Restored copy created.</p><button type="button" onClick={begin} disabled={pendingExisting}>Restore as copy</button></>}
  </section>;
}
