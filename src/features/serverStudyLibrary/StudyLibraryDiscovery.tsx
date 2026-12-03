import { useEffect, useId, useRef, useState } from 'react';
import type { ServerStudySummary } from './serverStudyLibrary';
import './studyLibraryDiscovery.css';

type Page = { studies: ServerStudySummary[]; nextCursor: string | null };
/** Search the owner-scoped metadata service in bounded pages, never study rows. */
export function StudyLibraryDiscovery({ loadPage, onOpen, refresh }: {
  loadPage: (search:string, cursor:string|null)=>Promise<Page>;
  onOpen: (id:string)=>void;
  refresh: string | number;
}) {
  const [draft,setDraft]=useState('');
  const [applied,setApplied]=useState<string|null>('');
  const [studies,setStudies]=useState<ServerStudySummary[]>([]);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [phase,setPhase]=useState<'loading'|'ready'|'error'|'editing'|'invalid'>('loading');
  const [message,setMessage]=useState('');
  const generation=useRef(0), loading=useRef(false);
  const help=useId();
  async function load(search:string,cursor:string|null) {
    if (loading.current) return;
    const ticket=++generation.current;
    loading.current=true; setPhase('loading'); setMessage('');
    try {
      const page=await loadPage(search,cursor);
      if(ticket!==generation.current) return;
      setStudies(current=>{
        if(!cursor) return page.studies;
        const seen=new Set(current.map(item=>item.id));
        return [...current,...page.studies.filter(item=>{if(seen.has(item.id))return false;seen.add(item.id);return true;})];
      });
      setNextCursor(page.nextCursor); setApplied(search); setPhase('ready');
    } catch(error) {
      if(ticket!==generation.current) return;
      setPhase('error'); setMessage(error instanceof Error ? error.message : 'Unable to load saved studies.');
    } finally { if(ticket===generation.current) loading.current=false; }
  }
  function invalidate() { generation.current++; loading.current=false; }
  useEffect(()=>{
    invalidate();setDraft('');setApplied('');setStudies([]);setNextCursor(null);void load('',null);
    return ()=>invalidate();
  },[refresh,loadPage]);
  function edit(value:string) {
    invalidate();setDraft(value);setApplied(null);setStudies([]);setNextCursor(null);setMessage('');setPhase('editing');
  }
  function search() {
    const value=draft.trim(); invalidate();setStudies([]);setNextCursor(null);
    if(new TextEncoder().encode(value).length>128) {setApplied(null);setMessage('Search must be at most 128 UTF-8 bytes. Use a shorter title.');setPhase('invalid');return;}
    setApplied(value);void load(value,null);
  }
  function clear() {invalidate();setDraft('');setStudies([]);setNextCursor(null);setApplied('');void load('',null);}
  return <section className="study-library-discovery" aria-label="Find saved studies">
    <p id={help}>Search saved study titles for this account. Results load in pages; choose Load more to see more.</p>
    <form className="study-library-discovery-controls" onSubmit={event=>{event.preventDefault();search();}}>
      <label>Search saved studies <input type="search" maxLength={128} value={draft} onChange={event=>edit(event.target.value)} aria-describedby={help}/></label>
      <button type="submit">Search</button>
      <button type="button" disabled={!draft && applied===''} onClick={clear}>Clear search</button>
    </form>
    {phase==='editing' && <p role="status">Press Search to apply this title filter.</p>}
    {phase==='loading' && <p role="status">Loading saved studies…</p>}
    {phase==='invalid' && <p role="alert">{message}</p>}
    {phase==='error' && <p role="alert">{message} <button type="button" onClick={()=>void load(applied ?? draft.trim(),studies.length ? nextCursor : null)}>Try again</button></p>}
    {(phase==='ready' || studies.length>0) && <p role="status" aria-atomic="true">Showing {studies.length.toLocaleString()} {studies.length===1?'study':'studies'}{nextCursor ? '; more results are available.' : '.'}</p>}
    {studies.length>0 && <div className="workspace-dataset-grid">{studies.map(study=><article className="workspace-dataset-card" key={study.id}>
      <h3>{study.title}</h3><button type="button" onClick={()=>onOpen(study.id)}>Open {study.title}</button>
    </article>)}</div>}
    {phase==='ready' && !studies.length && <p>{applied ? 'No saved studies match this search.' : 'No saved studies for this account.'}</p>}
    {nextCursor && phase!=='editing' && <button type="button" disabled={phase==='loading'} onClick={()=>void load(applied ?? '',nextCursor)}>Load more</button>}
  </section>;
}
