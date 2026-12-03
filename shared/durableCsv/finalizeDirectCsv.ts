import {directCsvLimit, directCsvObject, directCsvBucket, type DirectCsvScope} from './directStorageTus';
import {createHash} from 'node:crypto';
import {readCsvRows} from './readCsvRows';
const maxTextBatch=256*1024;
const maxExpandedBytes=16*1024*1024;
const parserChunk=16*1024;
export interface DirectCsvTransaction {
  append(batchNumber:number, rows:string[][]):Promise<void>;
  commit(info:{header:string[];width:number;rowCount:number;fileSize:number;sha256:string}):Promise<string>;
  rollback():Promise<void>;
}
/** Server helper: keep the original object private. Use a transaction that dies on request failure. */
export async function finalizeDirectCsv(
  origin:string, scope:DirectCsvScope, expectedBytes:number, ownerToken:string,
  open:(scope:DirectCsvScope)=>Promise<DirectCsvTransaction>,
  transport:typeof fetch=fetch, signal?:AbortSignal,
) {
  const u=new URL(origin);
  if(!/^[a-z]{20}\.supabase\.co$/.test(u.hostname)||u.protocol!=='https:'||u.port||origin!==u.origin) throw new Error('Invalid private Storage origin.');
  if(!Number.isSafeInteger(expectedBytes)||expectedBytes<=0||expectedBytes>directCsvLimit||!ownerToken) throw new Error('Invalid CSV byte count or sign-in.');
  const object=directCsvObject(scope);
  const response=await transport(origin+'/storage/v1/object/authenticated/'+directCsvBucket+'/'+object,{
    method:'GET', headers:{Authorization:'Bearer '+ownerToken},redirect:'error',cache:'no-store',credentials:'omit',signal,
  });
  if(response.status!==200 || !response.body || response.headers.has('Content-Range')) {await response.body?.cancel().catch(()=>{});throw new Error('Unable to read the complete private CSV.');}
  const length=response.headers.get('Content-Length');
  if(length!==null&&length!==String(expectedBytes)) {await response.body.cancel().catch(()=>{});throw new Error('Storage returned an incomplete CSV.');}
  const body=response.body;
  let bytes=0;
  const digest=createHash('sha256');
  async function* chunks() {
    const reader=body.getReader();
    let ended=false;
    try {
      for(;;) {
        signal?.throwIfAborted();
        const {value,done}=await reader.read();
        if(done) {ended=true;break;}
        if(!value.length) continue;
        bytes+=value.length;
        if(bytes>expectedBytes||value.includes(0)) throw new Error('Invalid CSV bytes.');
        digest.update(value);
        for(let i=0;i<value.length;i+=parserChunk) yield value.subarray(i,i+parserChunk);
      }
      if(bytes!==expectedBytes) throw new Error('The CSV is not complete.');
    } finally {if(!ended) await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  let tx:DirectCsvTransaction;
  try {tx=await open(scope);} catch(error){await body.cancel().catch(()=>{});throw error;}
  try {
    const encoder=new TextEncoder();
    let header:string[]|undefined,width=0,rowCount=0,total=0,batchIndex=0,batchBytes=2,batch:string[][]=[];
    const flush=async()=>{if(batch.length){await tx.append(batchIndex++,batch);batch=[];batchBytes=2;}};
    for await(const row of readCsvRows(chunks(),{maxChunkBytes:parserChunk,maxFieldChars:65536,maxColumns:5000,maxRows:100001})) {
      width=Math.max(width,row.length);
      if(!header){header=row;continue;}
      if(++rowCount*width>2_000_000) throw new Error('The study exceeds the cell limit.');
      const size=encoder.encode(JSON.stringify(row)).length+1;
      total+=size;
      if(size+2>maxTextBatch||total>maxExpandedBytes) throw new Error('The study exceeds the saved data limit.');
      if(batch.length&&(batch.length>=100||batchBytes+size>maxTextBatch)) await flush();
      batch.push(row);
      batchBytes+=size;
    }
    if(!header||!rowCount) throw new Error('CSV needs a header and data.');
    await flush();
    signal?.throwIfAborted();
    return await tx.commit({header,width,rowCount,fileSize:bytes,sha256:digest.digest('hex')});
  } catch(error) {await tx.rollback();throw error;}
}
