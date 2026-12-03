import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { copyBatchedStudy } from '../batched-study-copy';
import { reopenBatchedCsv } from '../resumable-study-local';
const pg=createRequire(import.meta.url)('pg');
const url=process.env.COPY_TEST_DATABASE_URL;
const owner={issuer:'synthetic',subject:'account-a'}, id='ad6934b0-a115-45af-b842-420643891900';
const batches=[Array.from({length:100},(_,i)=>[String(i),'early']),Array.from({length:100},(_,i)=>[String(i+100),'later']),[['200',''],['201','x'],['202',''],['203','x'],['204','last']]];
const study={batchedCsv:true,header:['id','answer'],width:2,rowCount:205,importedAt:'2026-01-01T00:00:00.000Z'};
describe.skipIf(!url)('independent synthetic copy transaction on disposable PostgreSQL',()=>{
 let pool:InstanceType<typeof pg.Pool>;
 beforeAll(async()=>{
  const target=new URL(url!);if(target.hostname!=='127.0.0.1'||target.pathname!=='/synthetic')throw Error('Requires a new disposable 127.0.0.1/synthetic database.');
  pool=new pg.Pool({connectionString:url});await pool.query('create schema explore_study_private');await pool.query('create role explore_study_service');
  await pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql','utf8'));await pool.query(await readFile('docs/validation/resumable-csv/copy-schema.sql','utf8'));
  await pool.query('insert into explore_study_private.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name) values($1,$2,$3,$4,$5::jsonb,$6)',[id,owner.issuer,owner.subject,'Synthetic source',JSON.stringify(study),'synthetic.csv']);
  await pool.query('insert into explore_study_private.resumable_uploads(id,owner_issuer,owner_subject,file_name,file_size,manifest,received,study_id) values($1,$2,$3,$4,$5,$6::jsonb,$5,$7)',[randomUUID(),owner.issuer,owner.subject,'synthetic.csv',1024,'[]',id]);
  for(let i=0;i<batches.length;i++)await pool.query('insert into explore_study_private.resumable_study_batches(study_id,batch_number,rows) values($1,$2,$3::jsonb)',[id,i,JSON.stringify(batches[i])]);
 });
 afterAll(async()=>{await pool?.end();});
 const action=(operationKey:string,title='Synthetic copy',sourceId=id)=>({sourceId,operationKey,title});
 const responseId=(r:{body:string})=>JSON.parse(r.body).id as string;
 const snapshot=async(studyId:string)=>{const r=await pool.query('select batch_number,rows from explore_study_private.resumable_study_batches where study_id=$1 order by batch_number',[studyId]);return r.rows;};
 it('keeps source immutable and makes one exact complete copy under concurrent same-key retry, then a distinct intentional copy',async()=>{
  const before=await snapshot(id), key=randomUUID();
  const [first,retry]=await Promise.all([copyBatchedStudy(pool,owner,action(key)),copyBatchedStudy(pool,owner,action(key))]);
  expect(first.statusCode).toBe(200);expect(retry.statusCode).toBe(200);const copied=responseId(first);expect(responseId(retry)).toBe(copied);expect(copied).not.toBe(id);
  const second=await copyBatchedStudy(pool,owner,action(randomUUID(),'Second synthetic copy'));expect(second.statusCode).toBe(200);expect(responseId(second)).not.toBe(copied);
  expect(await snapshot(id)).toEqual(before);expect(await snapshot(copied)).toEqual(before);expect(await snapshot(responseId(second))).toEqual(before);
  const metadata=await pool.query('select id,title,study from explore_study_private.resumable_studies where id=any($1::uuid[]) order by id',[[id,copied,responseId(second)]]);
  expect(metadata.rowCount).toBe(3);expect(metadata.rows.find((r:{id:string})=>r.id===id).study).toEqual(study);expect(metadata.rows.find((r:{id:string})=>r.id===copied).study.copiedFrom).toBe(id);
  const fresh=new pg.Pool({connectionString:url});try{const saved=(await fresh.query('select id,title,study from explore_study_private.resumable_studies where id=$1',[copied])).rows[0];for(let page=0;page<3;page++)expect((await reopenBatchedCsv(fresh,owner,copied,saved,page)).rows).toEqual(batches[page]);}finally{await fresh.end();}
  expect((await copyBatchedStudy(pool,owner,action(key,'Different title'))).statusCode).toBe(409);
 });
 it('rolls back all partial batches and receipt after an injected second-batch failure, and permits same-key retry',async()=>{
  const sourceBefore=await snapshot(id);const before=await pool.query('select (select count(*)::int from explore_study_private.resumable_studies) as studies,(select count(*)::int from explore_study_private.batched_copy_receipts) as receipts');
  let inserted=0;const failingPool={connect:async()=>{const client=await pool.connect();return {query:(sql:string,args?:unknown[])=>{if(sql.includes('insert into explore_study_private.resumable_study_batches')&&++inserted===2)throw Error('Synthetic failure');return client.query(sql,args);},release:()=>client.release()};}};
  const key=randomUUID();const failed=await copyBatchedStudy(failingPool,owner,action(key,'Recovered copy'));expect(failed.statusCode).not.toBe(200);
  const after=await pool.query('select (select count(*)::int from explore_study_private.resumable_studies) as studies,(select count(*)::int from explore_study_private.batched_copy_receipts) as receipts');expect(after.rows).toEqual(before.rows);expect(await snapshot(id)).toEqual(sourceBefore);
  const recovered=await copyBatchedStudy(pool,owner,action(key,'Recovered copy'));expect(recovered.statusCode).toBe(200);expect(await snapshot(responseId(recovered))).toEqual(sourceBefore);
 });
 it('rejects other owners, invalid identifiers and unverified size with no new copy',async()=>{
  const before=await pool.query('select count(*)::int as total from explore_study_private.resumable_studies');
  expect((await copyBatchedStudy(pool,{...owner,subject:'account-b'},action(randomUUID()))).statusCode).toBe(404);
  expect((await copyBatchedStudy(pool,owner,action('bad'))).statusCode).toBe(400);
  const unknown=randomUUID();await pool.query('insert into explore_study_private.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name) values($1,$2,$3,$4,$5::jsonb,$6)',[unknown,owner.issuer,owner.subject,'Synthetic unverified',JSON.stringify(study),'synthetic.csv']);
  expect((await copyBatchedStudy(pool,owner,action(randomUUID(),'Unverified',unknown))).statusCode).not.toBe(200);
  const after=await pool.query('select count(*)::int as total from explore_study_private.resumable_studies');expect(after.rows[0].total).toBe(before.rows[0].total+1);
 });
 it('enforces the owner copy quota without creating an eleventh copy and rejects an over-cap source record',async()=>{
  const before=await pool.query('select count(*)::int as total from explore_study_private.batched_copy_receipts where owner_issuer=$1 and owner_subject=$2',[owner.issuer,owner.subject]);
  for(let i=before.rows[0].total;i<10;i++)expect((await copyBatchedStudy(pool,owner,action(randomUUID(),`Quota copy ${i}`))).statusCode).toBe(200);
  expect((await copyBatchedStudy(pool,owner,action(randomUUID(),'One too many'))).statusCode).toBe(409);
  const count=await pool.query('select count(*)::int as total from explore_study_private.batched_copy_receipts where owner_issuer=$1 and owner_subject=$2',[owner.issuer,owner.subject]);expect(count.rows[0].total).toBe(10);
  await expect(pool.query('insert into explore_study_private.resumable_uploads(id,owner_issuer,owner_subject,file_name,file_size,manifest) values($1,$2,$3,$4,$5,$6::jsonb)',[randomUUID(),owner.issuer,owner.subject,'synthetic.csv',524289,'[]'])).rejects.toThrow();
 });

});
