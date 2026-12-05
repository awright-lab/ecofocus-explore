// Local disposable rehearsal only. Caller has authenticated the owner and
// enforced the local opt-in/loopback gate. No report state or source bytes are
// copied. The receipt and every bounded batch commit in the same transaction.
import { createHash, randomUUID } from 'node:crypto';
import { localCsvLimits } from '../../src/features/data/localCsvImportProtocol';
import { normalizeMatrix } from '../../src/features/data/datasetImportModel';
import { quotedJsonLength } from '../../shared/jsonSizeBudget';

type Owner = {issuer:string; subject:string};
type Db = {connect:()=>Promise<any>};
const schema='explore_study_private';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const localCopyLimits={copiesPerOwner:10,sourceBytes:524288,batchRows:100,batchBytes:256*1024,batches:5243} as const;
const response=(statusCode:number,value:unknown)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(value)});
export async function copyBatchedStudy(pool:Db, owner:Owner, body:unknown) {
 const v=body as {sourceId?:unknown;operationKey?:unknown;title?:unknown}|null;
 if(!v || typeof v!=='object' || Array.isArray(v) || typeof v.sourceId!=='string' || !uuid.test(v.sourceId) || typeof v.operationKey!=='string' || !uuid.test(v.operationKey) || typeof v.title!=='string' || !v.title.trim() || v.title.trim().length>200) return response(400,{error:'Invalid copy request.'});
 const sourceId=v.sourceId.toLowerCase(), operationKey=v.operationKey.toLowerCase(), title=v.title.trim();
 const client=await pool.connect();
 const lock=createHash('sha256').update(JSON.stringify([owner.issuer,owner.subject])).digest().readBigInt64BE().toString();
 let locked=false;
 try {
  // Acquire before the transaction so a waiting retry takes a fresh snapshot.
  await client.query('select pg_advisory_lock($1::bigint)',[lock]); locked=true;
  await client.query('begin isolation level repeatable read');
  const existing=await client.query(`select source_id,title,copy_id from ${schema}.batched_copy_receipts where owner_issuer=$1 and owner_subject=$2 and operation_key=$3`,[owner.issuer,owner.subject,operationKey]);
  if(existing.rows.length) {
   const receipt=existing.rows[0];
   if(receipt.source_id!==sourceId || receipt.title!==title) {await client.query('rollback');return response(409,{error:'This copy request key belongs to a different operation.'});}
   await client.query('commit');return response(200,{id:receipt.copy_id});
  }
  const quota=await client.query(`select count(*)::int as total from ${schema}.batched_copy_receipts where owner_issuer=$1 and owner_subject=$2`,[owner.issuer,owner.subject]);
  if(quota.rows[0].total>=localCopyLimits.copiesPerOwner){await client.query('rollback');return response(409,{error:'The local copy limit of 10 studies has been reached.'});}
  const found=await client.query(`select id,study,file_name from ${schema}.resumable_studies where id=$1 and owner_issuer=$2 and owner_subject=$3 for share`,[sourceId,owner.issuer,owner.subject]);
  if(found.rows.length!==1 || found.rows[0].study?.batchedCsv!==true){await client.query('rollback');return response(404,{error:'Study not found.'});}
  const source=found.rows[0], study=source.study;
  const origin=await client.query(`select file_size as source_bytes from ${schema}.resumable_uploads where study_id=$1 and owner_issuer=$2 and owner_subject=$3 union all select source_bytes from ${schema}.batched_copy_receipts where copy_id=$1 and owner_issuer=$2 and owner_subject=$3`,[sourceId,owner.issuer,owner.subject]);
  if(origin.rows.length!==1 || !Number.isSafeInteger(origin.rows[0].source_bytes) || origin.rows[0].source_bytes<1 || origin.rows[0].source_bytes>localCopyLimits.sourceBytes) throw Error('Invalid source size.');
  const sourceBytes=origin.rows[0].source_bytes;
  if(!Array.isArray(study.header) || !study.header.length || study.header.length>localCsvLimits.maxFields || !study.header.every((h:unknown)=>typeof h==='string' && h.length<=localCsvLimits.maxValueChars) || !Number.isSafeInteger(study.rowCount) || study.rowCount<1 || study.rowCount>localCsvLimits.maxRows || typeof study.importedAt!=='string' || !Number.isFinite(Date.parse(study.importedAt)) || typeof source.file_name!=='string' || !source.file_name.toLowerCase().endsWith('.csv') || source.file_name.length>200) throw Error('Invalid saved metadata.');
  let width=study.width;
  if(!Number.isSafeInteger(width)) {
   const result=await client.query(`select coalesce(max(jsonb_array_length(r.value)),0)::int as width from ${schema}.resumable_study_batches b cross join lateral jsonb_array_elements(b.rows) r(value) where b.study_id=$1`,[sourceId]);
   width=Math.max(study.header.length,result.rows[0].width);
  }
  if(!Number.isSafeInteger(width)||width<study.header.length||width>localCsvLimits.maxFields||study.rowCount>Math.floor(localCsvLimits.maxCells/width)) throw Error('Invalid saved width.');
  const norm=normalizeMatrix([study.header,Array(width).fill('')]);if(!norm)throw Error('Invalid header.');
  const maximum=localCsvLimits.maxExpandedRowJsonChars!;
  const base=2+Math.max(0,width-1)+norm.headers.reduce((sum,h)=>sum+quotedJsonLength(h,maximum)+1,0);
  const counts=await client.query(`select count(*)::int as total, coalesce(max(batch_number),-1)::int as last from ${schema}.resumable_study_batches where study_id=$1`,[sourceId]);
  const count=counts.rows[0].total;
  if(!Number.isSafeInteger(count)||count<1||count>localCopyLimits.batches||counts.rows[0].last!==count-1)throw Error('Invalid saved batches.');
  const copyId=randomUUID();
  const metadata={batchedCsv:true,header:study.header,width,rowCount:study.rowCount,importedAt:study.importedAt,copiedFrom:sourceId};
  await client.query(`insert into ${schema}.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name) values($1,$2,$3,$4,$5::jsonb,$6)`,[copyId,owner.issuer,owner.subject,title,JSON.stringify(metadata),source.file_name]);
  let rows=0,expanded=2+Math.max(0,study.rowCount-1);
  for(let batch=0;batch<count;batch++) {
   // The SQL-side upper bound also constrains transfer of malformed batches.
   const result=await client.query(`select rows from ${schema}.resumable_study_batches where study_id=$1 and batch_number=$2 and octet_length(rows::text)<=524288 for share`,[sourceId,batch]);
   const items=result.rows[0]?.rows;
   if(result.rows.length!==1 || !Array.isArray(items) || !items.length || items.length>localCopyLimits.batchRows || Buffer.byteLength(JSON.stringify(items),'utf8')>localCopyLimits.batchBytes) throw Error('Invalid batch.');
   for(const row of items) {
    if(!Array.isArray(row)||row.length>width||!row.every((cell:unknown)=>typeof cell==='string' && cell.length<=localCsvLimits.maxValueChars))throw Error('Invalid row.');
    expanded+=base;
    for(let column=0;column<width;column++)expanded+=quotedJsonLength(row[column]??'',maximum-expanded);
    if(expanded>maximum)throw Error('Expanded study exceeds limits.');
   }
   rows+=items.length;if(rows>study.rowCount)throw Error('Invalid row count.');
   await client.query(`insert into ${schema}.resumable_study_batches(study_id,batch_number,rows) values($1,$2,$3::jsonb)`,[copyId,batch,JSON.stringify(items)]);
  }
  if(rows!==study.rowCount)throw Error('Invalid row count.');
  await client.query(`insert into ${schema}.batched_copy_receipts(owner_issuer,owner_subject,operation_key,source_id,copy_id,title,source_bytes) values($1,$2,$3,$4,$5,$6,$7)`,[owner.issuer,owner.subject,operationKey,sourceId,copyId,title,sourceBytes]);
  await client.query('commit');return response(200,{id:copyId});
 } catch { try {await client.query('rollback');} catch { /* No success is returned after an uncertain rollback. */ } return response(400,{error:'The copy could not be completed. Check the library before retrying.'}); }
 finally {
  // Never return a connection with a session lock to the pool.
  let destroy=false;
  if(locked) { try { await client.query('select pg_advisory_unlock($1::bigint)',[lock]); } catch { destroy=true; } }
  client.release(destroy ? true : undefined);
 }
}
