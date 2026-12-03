import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {lookupBatchedCopy} from '../batched-copy-recovery';
const pg=createRequire(import.meta.url)('pg');
const url=process.env.COPY_RECOVERY_TEST_DATABASE_URL;
const owner={issuer:'synthetic',subject:'A'}, other={issuer:'synthetic',subject:'B'};
const source='5f251a07-c191-4df0-8578-5f42a1a1d011', copy='5f251a07-c191-4df0-8578-5f42a1a1d012';
const key='5f251a07-c191-4df0-8578-5f42a1a1d013', expired='5f251a07-c191-4df0-8578-5f42a1a1d014';
describe.skipIf(!url)('independent read-only copy recovery on disposable PostgreSQL',()=>{
 let pool:InstanceType<typeof pg.Pool>;
 beforeAll(async()=>{
  const target=new URL(url!);if(target.hostname!=='127.0.0.1'||target.pathname!=='/synthetic')throw Error('Use a new disposable loopback synthetic database.');
  pool=new pg.Pool({connectionString:url});
  await pool.query('create schema explore_study_private');await pool.query('create role explore_study_service');
  await pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql','utf8'));
  await pool.query(await readFile('docs/validation/resumable-csv/copy-schema.sql','utf8'));
  const metadata=JSON.stringify({batchedCsv:true,header:['v'],width:1,rowCount:1,importedAt:'2026-01-01T00:00:00Z'});
  for(const id of [source,copy])await pool.query('insert into explore_study_private.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name) values($1,$2,$3,$4,$5::jsonb,$6)',[id,owner.issuer,owner.subject,'Synthetic',metadata,'synthetic.csv']);
  await pool.query('insert into explore_study_private.batched_copy_receipts(owner_issuer,owner_subject,operation_key,source_id,copy_id,title,source_bytes) values($1,$2,$3,$4,$5,$6,$7)',[owner.issuer,owner.subject,key,source,copy,'Synthetic copy',100]);
 });
 afterAll(async()=>{await pool?.end();});
 it('returns the existing ID only to its owner, executes only SELECT and makes no database change',async()=>{
  const before=await pool.query('select (select count(*) from explore_study_private.resumable_studies)::int as studies,(select count(*) from explore_study_private.batched_copy_receipts)::int as receipts');
  const queries:string[]=[];const readOnly={query:async(sql:string,args:unknown[])=>{queries.push(sql);if(!/^\s*select\b/i.test(sql)||/\b(insert|update|delete|merge)\b/i.test(sql))throw Error('Status lookup attempted a write');return pool.query(sql,args);}};
  expect(await lookupBatchedCopy(readOnly,owner,key)).toEqual({id:copy});
  expect(await lookupBatchedCopy(readOnly,other,key)).toEqual({id:null});
  expect(await lookupBatchedCopy(readOnly,owner,expired)).toEqual({id:null});
  expect(queries).toHaveLength(3);
  const after=await pool.query('select (select count(*) from explore_study_private.resumable_studies)::int as studies,(select count(*) from explore_study_private.batched_copy_receipts)::int as receipts');
  expect(after.rows).toEqual(before.rows);
  await pool.query("update explore_study_private.batched_copy_receipts set created_at=now()-interval '16 minutes' where operation_key=$1",[key]);
  expect(await lookupBatchedCopy(readOnly,owner,key)).toEqual({id:null});
 });
});
