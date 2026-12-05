import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {listSavedStudiesPage} from '../owner-study-listing';
const pg=createRequire(import.meta.url)('pg');
const url=process.env.STUDY_LIST_TEST_DATABASE_URL;
const owner={issuer:'synthetic-list',subject:'A'},other={issuer:'synthetic-list',subject:'B'};
type Entry={id:string;title:string;kind:string;time:string};
const entries:Entry[]=[];
describe.skipIf(!url)('independent synthetic listing on disposable PostgreSQL',()=>{
 let pool:InstanceType<typeof pg.Pool>;
 beforeAll(async()=>{
  const target=new URL(url!);if(target.hostname!=='127.0.0.1'||target.pathname!=='/synthetic')throw Error('Use a new disposable loopback synthetic database.');
  pool=new pg.Pool({connectionString:url});await pool.query('create role explore_study_service');
  await pool.query(await readFile('docs/validation/ownership-sql/synthetic-owned-schema.sql','utf8'));
  await pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql','utf8'));
  await pool.query('create table public.owned_studies (id uuid primary key,owner_issuer text not null,owner_subject text not null,title text not null,updated_at timestamptz not null)');
  await pool.query("insert into public.owned_studies values('f1000000-0000-4000-8000-000000000000','synthetic-list','A','Synthetic legacy owned','2099-01-01T00:00:00Z')");
  async function add(entry:Entry,account=owner){
   if(entry.kind==='owned')await pool.query(`insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes,updated_at) values($1,$2,$3,$4,'{}'::jsonb,'synthetic.csv',$5,$6::timestamptz)`,[entry.id,account.issuer,account.subject,entry.title,Buffer.from('x'),entry.time]);
   else await pool.query(`insert into explore_study_private.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name,updated_at) values($1,$2,$3,$4,'{}'::jsonb,'synthetic.csv',$5::timestamptz)`,[entry.id,account.issuer,account.subject,entry.title,entry.time]);
  }
  for(let i=0;i<130;i++) {const e={id:`${(0xa0000000+i).toString(16)}-0000-4000-8000-000000000000`,title:i===0?'Literal %_ needle':i===1?'Literal XY needle':`Synthetic ${String(i).padStart(3,'0')}`,kind:i%2?'owned':'batched',time:'2026-12-03T01:02:03.123456Z'};entries.push(e);await add(e);}
  const earlier={id:'a1000000-0000-4000-8000-000000000000',title:'Earlier by one microsecond',kind:'owned',time:'2026-12-03T01:02:03.123455Z'};entries.push(earlier);await add(earlier);
  await add({id:'f0000000-0000-4000-8000-000000000000',title:'Other account only',kind:'owned',time:'2099-01-01T00:00:00.000000Z'},other);
 });
 afterAll(async()=>{await pool?.end();});
 it('pages all owned and batched metadata with microsecond, UUID and source tie order and no duplicates across boundaries',async()=>{
  const expected=[...entries].sort((a,b)=>b.time.localeCompare(a.time)||b.id.localeCompare(a.id)||b.kind.localeCompare(a.kind));
  const pages=[];let cursor:string|undefined;
  do {const page=await listSavedStudiesPage(pool,owner,{limit:17,cursor,includeBatched:true,usePrivate:true});expect(page.studies.length).toBeLessThanOrEqual(17);pages.push(...page.studies);cursor=page.nextCursor??undefined;}while(cursor);
  expect(pages).toEqual(expected.map(({id,title})=>({id,title})));expect(pages).toHaveLength(131);expect(pages.every(x=>Object.keys(x).sort().join(',')==='id,title')).toBe(true);
 });
 it('uses literal wildcard text and fences cursor to owner, search and cap',async()=>{
  const options={search:'%_ needle',includeBatched:true,usePrivate:true};
  expect((await listSavedStudiesPage(pool,owner,options)).studies).toEqual([{id:entries[0].id,title:'Literal %_ needle'}]);
  expect((await listSavedStudiesPage(pool,other,{...options,search:'Other account'})).studies.map(x=>x.title)).toEqual(['Other account only']);
  const first=await listSavedStudiesPage(pool,owner,{limit:2,includeBatched:true,usePrivate:true});expect(first.nextCursor).not.toBeNull();
  await expect(listSavedStudiesPage(pool,other,{limit:2,cursor:first.nextCursor!,includeBatched:true,usePrivate:true})).rejects.toThrow();
  await expect(listSavedStudiesPage(pool,owner,{limit:2,search:'changed',cursor:first.nextCursor!,includeBatched:true,usePrivate:true})).rejects.toThrow();
  await expect(listSavedStudiesPage(pool,owner,{limit:101,includeBatched:true,usePrivate:true})).rejects.toThrow();
 });
 it('merges legacy owned metadata with opt-in local batched metadata without private owned records',async()=>{
  const page=await listSavedStudiesPage(pool,owner,{limit:100,includeBatched:true,usePrivate:false});
  expect(page.studies[0].title).toBe('Synthetic legacy owned');expect(page.studies).toHaveLength(66);
  expect(page.studies.some(x=>x.title==='Earlier by one microsecond')).toBe(false);expect(page.nextCursor).toBeNull();
 });

 it('fails closed if an owned and batched record share a returned study ID',async()=>{
  const duplicated=entries[0];
  await pool.query(`insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes,updated_at) values($1,$2,$3,$4,'{}'::jsonb,'synthetic.csv',$5,$6::timestamptz)`,[duplicated.id,owner.issuer,owner.subject,'Collision copy',Buffer.from('x'),duplicated.time]);
  await expect(listSavedStudiesPage(pool,owner,{limit:100,search:'Literal %_ needle',includeBatched:true,usePrivate:true})).rejects.toThrow();
 });

});
