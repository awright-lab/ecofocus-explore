import {useEffect,useRef,useState} from 'react';
import {beginDirectCsv,continueDirectCsv,directCsvLimit,type DirectTusReceipt} from '../../../shared/durableCsv/directStorageTus';
import {activeIdentity,injectedSessionAdapter,sameIdentity} from './sessionAdapter';
const endpoint='/.netlify/functions/direct-csv';
type Study={id:string;title:string;row_count:number};
type Page=Study&{header:string[];rows:string[][];page:number;page_count:number;width:number};
/** Do not activate this feature on the existing public Study Library. */
export function isDirectCsvPreviewMode() {
  const env=(import.meta as ImportMeta&{env?:{VITE_EXPLORE_DIRECT_CSV_PREVIEW?:string}}).env;
  return env?.VITE_EXPLORE_DIRECT_CSV_PREVIEW==='1' &&
    typeof window!=='undefined' && /^deploy-preview-[0-9]+--ecofocus-explore\.netlify\.app$/.test(window.location.hostname);
}
export function DirectCsvPreviewPanel() {
  const [owner]=useState(()=>activeIdentity());
  const [file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [offset,setOffset]=useState(0);
  const [studies,setStudies]=useState<Study[]>([]);
  const [page,setPage]=useState<Page|null>(null);
  const alive=useRef(true);
  const upload=useRef<DirectTusReceipt|null>(null);
  const active=useRef<AbortController|null>(null);
  const studyId=useRef<string|null>(null);
  function verify() {if(!alive.current||!owner||!sameIdentity(owner,activeIdentity()))throw new Error('The signed-in account changed.');}
  async function session() {
    verify();
    const adapter=injectedSessionAdapter();
    if(!adapter?.getAccessToken||!owner)throw new Error('Sign in to save a study.');
    const accessToken=await adapter.getAccessToken();verify();return {subject:owner.subject,accessToken};
  }
  async function api(path:string,signal:AbortSignal,metadata?:unknown) {
    const current=await session();
    const response=await fetch(endpoint+path,{method:metadata?'POST':'GET',signal,cache:'no-store',redirect:'error',credentials:'same-origin',
      headers:{Authorization:'Bearer '+current.accessToken,...(metadata?{'Content-Type':'application/json'}:{})},
      body:metadata?JSON.stringify(metadata):undefined,
    });
    verify();
    if(!response.ok)throw new Error('Study Library could not complete that request.');
    const value=await response.json();verify();return value;
  }
  async function run(task:(signal:AbortSignal)=>Promise<void>) {
    if(active.current)return;
    const current=new AbortController();active.current=current;setBusy(true);setError('');setNotice('');
    try{await task(current.signal);}
    catch{if(alive.current)setError(current.signal.aborted?'Paused. Choose Resume to continue this upload.':'The request did not finish. Try again without reselecting the file.');}
    finally{if(active.current===current)active.current=null;if(alive.current)setBusy(false);}
  }
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort();};},[]);
  async function refresh(signal:AbortSignal) {
    const response=await api('?list=1',signal);
    if(!Array.isArray(response.studies))throw new Error('Invalid study list.');
    setStudies(response.studies);
  }
  async function reopen(id:string,p:number,signal:AbortSignal) {
    const response=await api('?id='+encodeURIComponent(id)+'&page='+p,signal);
    if(!Array.isArray(response.rows)||!Array.isArray(response.header))throw new Error('Invalid study page.');
    setPage(response);
  }
  async function save(signal:AbortSignal) {
    if(!file||!owner||!studyId.current)throw new Error('Select a CSV.');
    const title=file.name.replace(/\.csv$/i,'').trim();
    const issuer=new URL(owner.issuer);
    const ref=/^([a-z]{20})\.supabase\.co$/.exec(issuer.hostname)?.[1];
    if(!ref||issuer.protocol!=='https:'||issuer.pathname!=='/auth/v1')throw new Error('Invalid Storage project.');
    const scope={subject:owner.subject,importId:studyId.current};
    const options={storageOrigin:'https://'+ref+'.storage.supabase.co',scope,session,signal};
    upload.current??=await beginDirectCsv(options,file);
    await continueDirectCsv(options,upload.current,file,n=>{verify();setOffset(n);});
    const response=await api('',signal,{importId:scope.importId,title,fileSize:file.size});
    if(response.id!==scope.importId)throw new Error('Save was not confirmed.');
    setNotice('Study saved.');await refresh(signal);await reopen(response.id,0,signal);
  }
  if(!owner)return null;
  const visibleWidth=page?Math.min(page.width,30):0;
  return <section aria-label="Resumable CSV prototype" aria-busy={busy} className="workspace-home">
    <h2>Resumable CSV prototype</h2>
    <p>Upload a CSV up to 10 MiB. If the upload is interrupted, resume it in this tab. This preview does not publish or change reports.</p>
    <label>CSV file <input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{
      const selected=e.currentTarget.files?.[0];
      upload.current=null;studyId.current=null;setOffset(0);setFile(null);setError('');setNotice('');
      const title=selected?.name.replace(/\.csv$/i,'').trim();
      if(!selected||!title||title.length>200||!selected.name.toLowerCase().endsWith('.csv')||!selected.size||selected.size>directCsvLimit){setError('Choose a CSV up to 10 MiB with a valid file name.');return;}
      setFile(selected);studyId.current=crypto.randomUUID();
    }}/></label>
    <button disabled={!file||busy} onClick={()=>void run(save)}>{offset>0||upload.current?'Resume or retry save':'Upload and save study'}</button>
    {busy&&file&&<button onClick={()=>active.current?.abort()}>Pause current request</button>}
    {file&&<><label>Upload progress <progress value={offset} max={file.size}/></label><span>{offset.toLocaleString()} of {file.size.toLocaleString()} bytes</span></>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    <button disabled={busy} onClick={()=>void run(refresh)}>Load my saved CSV studies</button>
    {!!studies.length&&<ul>{studies.map(study=><li key={study.id}><button disabled={busy} onClick={()=>void run(signal=>reopen(study.id,0,signal))}>Open {study.title}</button></li>)}</ul>}
    {page&&<><h3>{page.title}</h3><p>{page.row_count.toLocaleString()} rows. Page {page.page+1} of {page.page_count}.</p>
      <button disabled={busy||page.page===0} onClick={()=>void run(signal=>reopen(page.id,page.page-1,signal))}>Previous page</button>
      <button disabled={busy||page.page+1>=page.page_count} onClick={()=>void run(signal=>reopen(page.id,page.page+1,signal))}>Next page</button>
      {page.width>visibleWidth&&<p>Showing the first {visibleWidth} fields of {page.width}.</p>}
      <div style={{overflowX:'auto'}}><table aria-label={page.title}><thead><tr>{Array.from({length:visibleWidth},(_,i)=><th key={i} scope="col">{page.header[i]||('Column '+(i+1))}</th>)}</tr></thead>
        <tbody>{page.rows.map((row,i)=><tr key={i}>{Array.from({length:visibleWidth},(_,j)=><td key={j}>{row[j]??''}</td>)}</tr>)}</tbody></table></div>
    </>}
  </section>;
}
