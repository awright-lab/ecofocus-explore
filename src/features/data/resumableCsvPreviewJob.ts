import { resumablePreviewMaxBytes, resumablePreviewMaxRows, type ResumableCsvPreview } from './resumableCsvPreview';

export function runResumableCsvPreview(file:File, signal:AbortSignal):Promise<ResumableCsvPreview> {
 return new Promise((resolve,reject)=>{
  let worker:Worker|undefined, finished=false;
  let timeout:ReturnType<typeof setTimeout>|undefined;
  function finish(error?:Error, preview?:ResumableCsvPreview) {
   if(finished)return; finished=true; clearTimeout(timeout); signal.removeEventListener('abort',cancel);
   if(worker){worker.onmessage=worker.onerror=worker.onmessageerror=null;worker.terminate();}
   if(error)reject(error);else resolve(preview!);
  }
  function cancel(){finish(new DOMException('Local import canceled. No study was added.','AbortError'));}
  if(signal.aborted){cancel();return;}
  signal.addEventListener('abort',cancel);
  try {
   worker=new Worker(new URL('./resumableCsvPreview.worker.ts',import.meta.url),{type:'module'});
   worker.onerror=worker.onmessageerror=()=>finish(new Error('Background preview is unavailable. Keep the source file.'));
   worker.onmessage=event=>{
    const data=event.data;
    if(data?.type==='error') {finish(new Error(typeof data.message==='string'?data.message.slice(0,2000):'CSV preview failed.'));return;}
    const p=data?.preview;
    if(data?.type!=='complete' || p?.kind!=='resumable-preview' || p.title!==file.name.replace(/\.[^.]+$/,'') || !Number.isSafeInteger(p.rowCount) || p.rowCount<1 || p.rowCount>1_000_000 || !Array.isArray(p.headers) || !p.headers.length || p.headers.length>5000 || !p.headers.every((x:unknown)=>typeof x==='string') || p.rowCount>Math.floor(2_000_000/p.headers.length) || !Array.isArray(p.sampleRows) || p.sampleRows.length>Math.min(resumablePreviewMaxRows,p.rowCount) || !p.sampleRows.every((row:unknown)=>Array.isArray(row) && row.length<=p.headers.length && row.every(cell=>typeof cell==='string' && cell.length<=128*1024)) || new TextEncoder().encode(JSON.stringify(p.sampleRows)).length>resumablePreviewMaxBytes) {finish(new Error('Invalid preview response.'));return;}
    finish(undefined,p);
   };
   timeout=setTimeout(()=>finish(new Error('Local preview stopped responding. Keep the source file and try again.')),60_000);
   worker.postMessage({file});
  } catch {finish(new Error('Background preview could not start. Keep the source file.'));}
 });
}
