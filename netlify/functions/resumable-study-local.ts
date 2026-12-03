// Local rehearsal only; the handler is unreachable unless explicitly enabled
// with a loopback database. The caller has already verified the JWT.
import { createHash, randomUUID } from "node:crypto";
import { readCsvRows } from "../../shared/durableCsv/readCsvRows";
import { normalizeMatrix } from "../../src/features/data/datasetImportModel";
import { localCsvLimits } from "../../src/features/data/localCsvImportProtocol";
import { quotedJsonLength } from "../../shared/jsonSizeBudget";
import { recordInitialRevision } from "./batched-study-history";

type Owner = {issuer:string; subject:string};
type Db = {connect:()=>Promise<any>};
const reply = (statusCode:number, data:unknown) => ({statusCode,headers:{"Content-Type":"application/json","Cache-Control":"no-store"},body:JSON.stringify(data)});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const schema = 'explore_study_private';
const batchScope=`from ${schema}.resumable_study_batches b join ${schema}.resumable_studies s on s.id=b.study_id where s.id=$1 and s.owner_issuer=$2 and s.owner_subject=$3`;
export const frequencyLimits={distinctValues:512,distinctUtf8Bytes:64*1024,labelUtf8Bytes:256,responseUtf8Bytes:16*1024,top:10} as const;
async function savedWidth(pool:any, owner:Owner, id:string, saved:any) {
 let width=saved.study.width;
 if(!Number.isSafeInteger(width)) {
  const result=await pool.query(`select coalesce(max(jsonb_array_length(r.value)),0)::int as width ${batchScope.replace(' where ', ' cross join lateral jsonb_array_elements(b.rows) r(value) where ')}`,[id,owner.issuer,owner.subject]);
  width=Math.max(saved.study.header.length,result.rows[0].width);
 }
 if(width<1 || width>localCsvLimits.maxFields) throw new Error('Invalid saved width.');
 return width as number;
}
// CSV import trims each cell with JavaScript trim(). Missing trailing cells and
// the resulting empty strings are blank. Entirely blank records are excluded
// by the parser before storage and thus are not part of the study total.
export async function summarizeBatchedCsv(pool:any, owner:Owner, id:string, saved:any, column:number) {
 const width=await savedWidth(pool,owner,id,saved);
 if(!Number.isSafeInteger(column) || column<0 || column>=width) throw new RangeError('Invalid study column.');
 const query=`select count(*)::int as total, count(*) filter (where coalesce(r.value ->> $4::int,'') <> '')::int as populated ${batchScope.replace(' where ', ' cross join lateral jsonb_array_elements(b.rows) r(value) where ')}`;
 const result=await pool.query(query,[id,owner.issuer,owner.subject,column]);
 const {total,populated}=result.rows[0];
 if(!Number.isSafeInteger(total) || total!==saved.study.rowCount || !Number.isSafeInteger(populated) || populated<0 || populated>total) throw new Error('Invalid saved study.');
 const counts={id,column,total,populated,blank:total-populated};
 const unavailable=(reason:string)=>({...counts,frequencies:{status:'unavailable',reason}});
 if(!populated) return {...counts,frequencies:{status:'available',entries:[],other:0}};
 // Read only the selected value from one stored batch at a time. The map is
 // bounded before inserting any new label; counts above were independently
 // computed over the complete study and remain valid if grouping stops.
 const values=new Map<string,number>(); let distinctBytes=0, scanned=0, nonblank=0;
 try {
  for(let batch=0;scanned<total;batch++) {
   const selected=await pool.query(`select case when r.value -> $4::int is null then '' when jsonb_typeof(r.value -> $4::int)='string' then r.value ->> $4::int else null end as value ${batchScope.replace(' where ', ' cross join lateral jsonb_array_elements(b.rows) with ordinality r(value,ord) where ')} and b.batch_number=$5 order by r.ord`,[id,owner.issuer,owner.subject,column,batch]);
   if(!selected.rows.length || selected.rows.length>100 || scanned+selected.rows.length>total) return unavailable('processing_error');
   scanned+=selected.rows.length;
   for(const item of selected.rows) {
    const value=item.value;
    if(typeof value!=='string') return unavailable('processing_error');
    if(!value) continue;
    nonblank++;
    const existing=values.get(value);
    if(existing!==undefined) {values.set(value,existing+1);continue;}
    const bytes=Buffer.byteLength(value,'utf8');
    if(bytes>frequencyLimits.labelUtf8Bytes) return unavailable('label_limit');
    if(values.size>=frequencyLimits.distinctValues) return unavailable('cardinality_limit');
    if(distinctBytes+bytes>frequencyLimits.distinctUtf8Bytes) return unavailable('distinct_bytes_limit');
    distinctBytes+=bytes; values.set(value,1);
   }
  }
  if(nonblank!==populated) return unavailable('processing_error');
  // Bytewise UTF-8 order gives deterministic ties independent of DB locale.
  const entries=Array.from(values,([label,count])=>({label,count})).sort((a,b)=>b.count-a.count || Buffer.compare(Buffer.from(a.label),Buffer.from(b.label))).slice(0,frequencyLimits.top);
  const other=populated-entries.reduce((sum,entry)=>sum+entry.count,0);
  const complete={...counts,frequencies:{status:'available',entries,other}};
  if(Buffer.byteLength(JSON.stringify(complete),'utf8')>frequencyLimits.responseUtf8Bytes) return unavailable('response_limit');
  return complete;
 } catch {return unavailable('processing_error');}
}
// One saved batch is one page. Batches are immutable after finalization and
// may have fewer than 100 rows when the byte limit is reached.
export async function reopenBatchedCsv(pool:any, owner:Owner, id:string, saved:any, page:number) {
 const args=[id,owner.issuer,owner.subject];
 const scope=batchScope;
 const stats=await pool.query(`select count(*)::int as pages, coalesce(max(b.batch_number),-1)::int as last, coalesce(sum(jsonb_array_length(b.rows)),0)::int as total, coalesce(sum(jsonb_array_length(b.rows)) filter (where b.batch_number < $4),0)::int as start ${scope}`,[...args,page]);
 const {pages,last,total,start}=stats.rows[0];
 if(!Number.isSafeInteger(page) || page<0 || page>=pages) throw new RangeError('Invalid saved page.');
 if(last!==pages-1 || total!==saved.study.rowCount) throw new Error('Invalid saved study.');
 const width=await savedWidth(pool,owner,id,saved);
 const normalized=normalizeMatrix([saved.study.header,Array(width).fill('')]);
 if(!normalized) throw new Error('Invalid saved header.');
 const selected=await pool.query(`select b.rows ${scope} and b.batch_number=$4`,[...args,page]);
 const rows=selected.rows[0]?.rows;
 if(selected.rows.length!==1 || !Array.isArray(rows) || !rows.length || rows.length>100 || start+rows.length>total) throw new Error('Invalid saved page.');
 return {kind:'paged',id,title:saved.title,rowCount:total,headers:normalized.headers,page,pageCount:pages,start,rows};
}
export async function localResumable(pool:Db, owner:Owner, event:any) {
 let body:any; try { body=JSON.parse(event.body || '{}'); } catch { return reply(400,{error:'Invalid upload request.'}); }
 if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400,{error:'Invalid upload request.'});
 const client=await pool.connect();
 try {
  await client.query('begin');
  if (body.action==='start') {
   if(typeof body.name!=='string' || !body.name.toLowerCase().endsWith('.csv') || !body.name.slice(0,-4).trim() || body.name.length>200 || !Number.isSafeInteger(body.size) || body.size<1 || body.size>524288 || !Array.isArray(body.manifest) || body.manifest.length!==Math.ceil(body.size/16384) || !body.manifest.every((hash:unknown)=>typeof hash==='string' && /^[0-9a-f]{64}$/.test(hash))) {await client.query('rollback'); return reply(400,{error:'Choose a CSV up to 512 KiB.'});}
   const id=randomUUID(); await client.query(`insert into ${schema}.resumable_uploads(id,owner_issuer,owner_subject,file_name,file_size,manifest) values($1,$2,$3,$4,$5,$6::jsonb)`,[id,owner.issuer,owner.subject,body.name,body.size,JSON.stringify(body.manifest)]);
   await client.query('commit'); return reply(200,{id,received:0});
  }
  if(typeof body.id!=='string' || !uuid.test(body.id)) {await client.query('rollback');return reply(400,{error:'Invalid upload request.'});}
  const found=await client.query(`select * from ${schema}.resumable_uploads where id=$1 and owner_issuer=$2 and owner_subject=$3 and created_at>now()-interval '1 day' for update`,[body.id,owner.issuer,owner.subject]);
  if(!found.rows.length){await client.query('rollback');return reply(404,{error:'Upload not found.'});}
  const upload=found.rows[0];
  if(body.action==='recover') {await client.query('commit');return reply(200,{id:upload.study_id ?? null});}
  if(body.action==='status') {await client.query('commit');return reply(200,{name:upload.file_name,size:upload.file_size,received:upload.received,manifest:upload.manifest});}
  if(body.action==='cancel') { if(upload.study_id){await client.query('rollback');return reply(409,{error:'Upload already finalized.'});} await client.query(`delete from ${schema}.resumable_uploads where id=$1`,[body.id]);await client.query('commit');return reply(200,{canceled:true}); }
  if(body.action==='chunk') {
   if(!Number.isSafeInteger(body.position) || body.position<0 || body.position%16384!==0 || typeof body.data!=='string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.data)) {await client.query('rollback');return reply(400,{error:'Invalid chunk.'});}
   const bytes=Buffer.from(body.data,'base64'); const expected=Math.min(16384,upload.file_size-body.position);
   if(expected<1 || bytes.length!==expected || body.position>upload.received || createHash('sha256').update(bytes).digest('hex')!==upload.manifest[body.position/16384]){await client.query('rollback');return reply(409,{error:'Unexpected upload position.'});}
   if(body.position<upload.received) {const previous=await client.query(`select bytes from ${schema}.resumable_chunks where upload_id=$1 and position=$2`,[body.id,body.position]);if(previous.rows.length!==1 || !bytes.equals(previous.rows[0].bytes)){await client.query('rollback');return reply(409,{error:'The selected file does not match the interrupted upload.'});}}
   else {if (upload.study_id) {await client.query('rollback');return reply(409,{error:'Upload already finalized.'});} await client.query(`insert into ${schema}.resumable_chunks(upload_id,position,bytes,sha256) values($1,$2,$3,$4)`,[body.id,body.position,bytes,createHash('sha256').update(bytes).digest('hex')]);upload.received+=bytes.length;await client.query(`update ${schema}.resumable_uploads set received=$2 where id=$1`,[body.id,upload.received]);}
   await client.query('commit');return reply(200,{received:upload.received});
  }
  if(body.action==='finalize') {
   if(upload.study_id){await client.query('commit');return reply(200,{id:upload.study_id});}
   if(upload.received!==upload.file_size){await client.query('rollback');return reply(409,{error:'Upload is incomplete.'});}
   async function* chunks(){for(let offset=0;offset<upload.file_size;offset+=16384){const r=await client.query(`select bytes from ${schema}.resumable_chunks where upload_id=$1 and position=$2`,[body.id,offset]);if(r.rows.length!==1 || r.rows[0].bytes.includes(0))throw new Error('Invalid CSV.');yield new Uint8Array(r.rows[0].bytes);}}
   const limits={maxChunkBytes:16384,maxFieldChars:localCsvLimits.maxValueChars,maxColumns:localCsvLimits.maxFields,maxRows:localCsvLimits.maxRows+1};
   // First pass establishes the final width before normalizing any row: later
   // rows may introduce columns absent from the header and earlier records.
   let header:string[] | undefined, width=0, count=0;
   for await(const row of readCsvRows(chunks(),limits)) {
    if (!header) header=row; else count++;
    width=Math.max(width,row.length);
    if(count>localCsvLimits.maxRows || count>Math.floor(localCsvLimits.maxCells/width)) throw new Error('CSV exceeds import limits.');
   }
   if (!header || !count) throw new Error('CSV needs a header and data.');
   const normalized=normalizeMatrix([header,Array(width).fill('')]);
   if (!normalized) throw new Error('Invalid CSV.');
   const headers=normalized.headers, maximum=localCsvLimits.maxExpandedRowJsonChars!;
   const base=2+Math.max(0,width-1)+headers.reduce((sum,h)=>sum+quotedJsonLength(h,maximum)+1,0);
   let expanded=2+Math.max(0,count-1), batch:string[][]=[], batchBytes=2, batchNumber=0, seen=0;
   const id=randomUUID(), title=upload.file_name.replace(/\.[^.]+$/, '');
   await client.query(`insert into ${schema}.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name) values($1,$2,$3,$4,$5::jsonb,$6)`,[id,owner.issuer,owner.subject,title,JSON.stringify({batchedCsv:true,header,width,rowCount:count,importedAt:new Date().toISOString()}),upload.file_name]);
   async function flush() {
    if (!batch.length) return;
    await client.query(`insert into ${schema}.resumable_study_batches(study_id,batch_number,rows) values($1,$2,$3::jsonb)`,[id,batchNumber++,JSON.stringify(batch)]);
    batch=[]; batchBytes=2;
   }
   for await(const row of readCsvRows(chunks(),limits)) {
    if (seen++===0) continue;
    expanded+=base;
    for(let column=0;column<width;column++) expanded+=quotedJsonLength(row[column] ?? '',maximum-expanded);
    if(expanded>maximum) throw new Error('Expanded study exceeds import limits.');
    const bytes=Buffer.byteLength(JSON.stringify(row),'utf8');
    if(bytes+2>256*1024) throw new Error('CSV row exceeds batch limit.');
    if(batch.length && (batch.length===100 || batchBytes+bytes+1>256*1024)) await flush();
    batch.push(row); batchBytes+=bytes+1;
   }
   if(seen!==count+1) throw new Error('CSV changed during finalization.');
   await flush();
   await recordInitialRevision(client,owner,id,count);
   await client.query(`update ${schema}.resumable_uploads set study_id=$2 where id=$1`,[body.id,id]);await client.query('commit');return reply(200,{id});
  }
  await client.query('rollback');return reply(400,{error:'Invalid upload request.'});
 } catch {await client.query('rollback');return reply(400,{error:'The upload could not be processed. No study was created by this attempt.'});} finally {client.release();}
}
