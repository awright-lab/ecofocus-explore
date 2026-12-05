import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { crossTabBatchedCsv } from '../batched-cross-tab';
const pg = createRequire(import.meta.url)('pg');
const url = process.env.CROSSTAB_TEST_DATABASE_URL;
const owner = {issuer:'synthetic-crosstab',subject:'A'};
const id='ad6934b0-a115-45af-b842-420643891900';
const overflowId='ad6934b0-a115-45af-b842-420643891901';
const emptyId='ad6934b0-a115-45af-b842-420643891902';
const labelId='ad6934b0-a115-45af-b842-420643891903';
describe.skipIf(!url)('independent cross-tab synthetic PostgreSQL verification',()=>{
 let pool: InstanceType<typeof pg.Pool>;
 beforeAll(async()=>{
   const target=new URL(url!); if(target.hostname!=='127.0.0.1'||target.pathname!=='/synthetic') throw Error('Requires a new disposable 127.0.0.1/synthetic database.');
   pool=new pg.Pool({connectionString:url});
   await pool.query('create schema explore_study_private');await pool.query('create role explore_study_service');
   await pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql','utf8'));
   const add=async(studyId:string,batches:string[][][])=>{
     const total=batches.flat().length;
     await pool.query('insert into explore_study_private.resumable_studies (id,owner_issuer,owner_subject,title,study,file_name) values ($1,$2,$3,$4,$5::jsonb,$6)',[studyId,owner.issuer,owner.subject,'Synthetic',JSON.stringify({rowCount:total,width:2,header:['A','B']}),'synthetic.csv']);
     for(let i=0;i<batches.length;i++)await pool.query('insert into explore_study_private.resumable_study_batches (study_id,batch_number,rows) values ($1,$2,$3::jsonb)',[studyId,i,JSON.stringify(batches[i])]);
   };
   await add(id,[Array.from({length:100},()=>['Red','Yes']), [...Array.from({length:40},()=>['Blue','No']),...Array.from({length:20},()=>['Red','No']),...Array.from({length:20},()=>['','Yes']),...Array.from({length:20},()=>['Blue',''])]]);
   await add(overflowId,[Array.from({length:13},(_,i)=>[`category-${String(i).padStart(2,'0')}`,'Yes'])]);
   await add(emptyId,[[['','Yes'],['Red',''],['','']]]);
   await add(labelId,[[['x'.repeat(257),'Yes']]]);
 });
 afterAll(async()=>{await pool?.end();});
 it('computes exact pairs over all batches and excludes either missing dimension',async()=>{
   const actual=await crossTabBatchedCsv(pool,owner,id,{study:{rowCount:200,width:2,header:['A','B']}},0,1);
   expect(actual).toEqual({id,rowColumn:0,columnColumn:1,total:200,valid:160,missing:40,crosstab:{status:'available',rows:['Blue','Red'],columns:['No','Yes'],counts:[[40,0],[20,100]]}});
   const reverse=await crossTabBatchedCsv(pool,owner,id,{study:{rowCount:200,width:2,header:['A','B']}},1,0);
   expect(reverse.crosstab).toEqual({status:'available',rows:['No','Yes'],columns:['Blue','Red'],counts:[[40,20],[0,100]]});
 });
 it('reports category and label overflow honestly and preserves complete counts',async()=>{
   const a=await crossTabBatchedCsv(pool,owner,overflowId,{study:{rowCount:13,width:2,header:['A','B']}},0,1);
   expect(a).toMatchObject({total:13,valid:13,missing:0,crosstab:{status:'unavailable',reason:'category_limit'}});
   const b=await crossTabBatchedCsv(pool,owner,labelId,{study:{rowCount:1,width:2,header:['A','B']}},0,1);
   expect(b).toMatchObject({total:1,valid:1,missing:0,crosstab:{status:'unavailable',reason:'label_limit'}});
 });
 it('gives an empty table for zero valid pairs and refuses another owner',async()=>{
   const zero=await crossTabBatchedCsv(pool,owner,emptyId,{study:{rowCount:3,width:2,header:['A','B']}},0,1);
   expect(zero).toMatchObject({total:3,valid:0,missing:3,crosstab:{status:'available',rows:[],columns:[],counts:[]}});
   await expect(crossTabBatchedCsv(pool,{...owner,subject:'B'},id,{study:{rowCount:200,width:2,header:['A','B']}},0,1)).rejects.toThrow();
 });
});
