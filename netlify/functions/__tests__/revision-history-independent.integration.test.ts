import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { createRequire } from 'node:module';
import { randomUUID,createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { localResumable } from '../resumable-study-local';
import { readBatchedHistory } from '../batched-study-history';
const pg=createRequire(import.meta.url)('pg');
const url=process.env.REVISION_TEST_DATABASE_URL;
const owner={issuer:'synthetic',subject:'a'}, other={issuer:'synthetic',subject:'b'};
describe.skipIf(!url)('independent initial history in disposable PostgreSQL',()=>{
 let pool:InstanceType<typeof pg.Pool>;
 beforeAll(async()=>{const target=new URL(url!);if(target.hostname!=='127.0.0.1'||target.pathname!=='/synthetic')throw Error('Use a new disposable loopback synthetic database.');pool=new pg.Pool({connectionString:url});await pool.query('create schema explore_study_private');await pool.query('create role explore_study_service');await pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql','utf8'));await pool.query(await readFile('docs/validation/resumable-csv/revision-schema.sql','utf8'));});
 afterAll(async()=>{await pool?.end();});
 const send=(body:unknown)=>localResumable(pool,owner,{body:JSON.stringify(body)});
 async function start(bytes:Buffer) {const manifest=Array.from({length:Math.ceil(bytes.length/16384)},(_,i)=>createHash('sha256').update(bytes.subarray(i*16384,(i+1)*16384)).digest('hex'));const started=await send({action:'start',name:'synthetic.csv',size:bytes.length,manifest});expect(started.statusCode).toBe(200);return JSON.parse(started.body).id as string;}
 async function stage(id:string,bytes:Buffer) {for(let pos=0;pos<bytes.length;pos+=16384) expect((await send({action:'chunk',id,position:pos,data:bytes.subarray(pos,pos+16384).toString('base64')})).statusCode).toBe(200);}
 it('records a single initial revision atomically only after successful finalization and retries same upload without duplicates',async()=>{
  const csv=Buffer.from('id,answer\n1,yes\n2,no\n'); const upload=await start(csv);
  expect((await send({action:'finalize',id:upload})).statusCode).not.toBe(200);
  expect((await pool.query('select count(*)::int n from explore_study_private.batched_study_revisions')).rows[0].n).toBe(0);
  await stage(upload,csv);const first=await send({action:'finalize',id:upload});expect(first.statusCode).toBe(200);
  const id=JSON.parse(first.body).id as string;const retry=await send({action:'finalize',id:upload});expect(JSON.parse(retry.body).id).toBe(id);
  const history=await readBatchedHistory(pool,owner,id);expect(history).toMatchObject({studyId:id,status:'available',revisions:[{label:'Initial revision',rowCount:2}]});
  expect(history!.revisions).toHaveLength(1);expect(Number.isFinite(Date.parse(history!.revisions[0].createdAt))).toBe(true);
  expect((await pool.query('select count(*)::int n from explore_study_private.batched_study_revisions')).rows[0].n).toBe(1);
  expect(await readBatchedHistory(pool,other,id)).toBeNull();
 });
 it('rolls back study and batches when revision recording fails, then permits a same-upload retry',async()=>{
  const csv=Buffer.from('id,answer\n1,yes\n2,no\n');const upload=await start(csv);await stage(upload,csv);
  const counts=async()=> (await pool.query('select (select count(*)::int from explore_study_private.resumable_studies) as studies,(select count(*)::int from explore_study_private.resumable_study_batches) as batches,(select count(*)::int from explore_study_private.batched_study_revisions) as revisions')).rows[0];
  const before=await counts();const failingPool={connect:async()=>{const client=await pool.connect();return {query:(sql:string,args?:unknown[])=>{if(sql.toLowerCase().includes('insert into explore_study_private.batched_study_revisions'))throw Error('Synthetic revision insert failure');return client.query(sql,args);},release:()=>client.release()};}};
  const failed=await localResumable(failingPool,owner,{body:JSON.stringify({action:'finalize',id:upload})});expect(failed.statusCode).not.toBe(200);expect(await counts()).toEqual(before);
  expect((await pool.query('select study_id from explore_study_private.resumable_uploads where id=$1',[upload])).rows[0].study_id).toBeNull();
  expect((await send({action:'finalize',id:upload})).statusCode).toBe(200);
 });
 it('does not record a revision or study for a malformed upload, and does not backfill an old batched study',async()=>{
  const bad=Buffer.from('id,answer\n1,"unfinished');const upload=await start(bad);await stage(upload,bad);
  const before=(await pool.query('select count(*)::int n from explore_study_private.batched_study_revisions')).rows[0].n;
  expect((await send({action:'finalize',id:upload})).statusCode).not.toBe(200);
  expect((await pool.query('select study_id from explore_study_private.resumable_uploads where id=$1',[upload])).rows[0].study_id).toBeNull();
  expect((await pool.query('select count(*)::int n from explore_study_private.batched_study_revisions')).rows[0].n).toBe(before);
  const old=randomUUID();const study={batchedCsv:true,header:['id'],width:1,rowCount:1,importedAt:'2026-01-01T00:00:00Z'};
  await pool.query('insert into explore_study_private.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name) values($1,$2,$3,$4,$5::jsonb,$6)',[old,owner.issuer,owner.subject,'Synthetic old',JSON.stringify(study),'old.csv']);
  expect(await readBatchedHistory(pool,owner,old)).toEqual({studyId:old,status:'not_recorded',revisions:[]});
  expect((await pool.query('select count(*)::int n from explore_study_private.batched_study_revisions')).rows[0].n).toBe(before);
 });
});
