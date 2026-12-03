import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {expect,test} from 'vitest';
const pgModule=process.env.EXPLORE_PGLITE_ENTRY;
test.skipIf(!pgModule)('audit reports only old unclaimed objects in exact fixture folders',async()=>{
  if(!pgModule?.startsWith('/tmp/'))throw Error('Expected disposable local dependency.');
  const {PGlite}=await import(/* @vite-ignore */pathToFileURL(pgModule).href);
  const db=new PGlite();
  const owner='efabfb99-a2bc-4657-a269-73a0b56172ac';
  const owner2='802db84c-59ea-40c0-95b5-64a0d82ec88d';
  const outsider='3daf2d66-d082-4c04-9a68-dc32c743e253';
  const issuer='https://abcdefghijklmnopqrst.supabase.co/auth/v1';
  const saved='dd7d8e7f-4dbb-4849-8da3-b513137cac09';
  const orphan='2968e12b-0a5c-4409-838d-be6203596a24';
  try{
    await db.exec(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
    await db.exec('create schema storage; create table storage.objects(bucket_id text,owner_id text,name text,created_at timestamptz)');
    await db.query(`insert into explore_study_private.direct_csv_studies(owner_issuer,owner_subject,import_id,title,file_size,published,header,width,row_count,page_count,file_sha256)
      values ($1,$2,$3,'saved',256,true,'["brand"]',1,1,1,$4)`,[issuer,owner,saved,'a'.repeat(64)]);
    for(const [bucket,who,path,age] of [
      ['explore-private-csv',owner,owner+'/'+orphan+'.csv',8],
      ['explore-private-csv',owner,owner+'/'+saved+'.csv',8],
      ['explore-private-csv',owner2,owner2+'/'+orphan+'.csv',2],
      ['explore-private-csv',owner2,owner+'/'+orphan+'.csv',8],
      ['explore-private-csv',outsider,outsider+'/'+orphan+'.csv',8],
      ['explore-private-csv',owner,owner+'/incomplete.csv',8],
      ['other-bucket',owner,owner+'/'+orphan+'.csv',9],
    ])await db.query("insert into storage.objects values ($1,$2,$3, now()-($4::int*interval '1 day'))",[bucket,who,path,age]);
    const audit=await readFile(new URL('./retention-audit.sql',import.meta.url),'utf8');
    const result=await db.query(audit,[owner,owner2,issuer]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({owner_id:owner,object_name:owner+'/'+orphan+'.csv'});
    expect((await db.query('select count(*)::int as n from storage.objects')).rows).toEqual([{n:7}]);
  }finally{await db.close();}
},35000);
