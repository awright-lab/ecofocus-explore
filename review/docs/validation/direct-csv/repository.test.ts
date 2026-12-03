import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {test,expect} from 'vitest';
import {openDirectCsvTransaction,reopenDirectCsvPage} from '../../../netlify/functions/direct-csv-repository';

const pgModule=process.env.EXPLORE_PGLITE_ENTRY;
test.skipIf(!pgModule)('Postgres persists ordered rows, retries idempotently and rolls back partial import',async()=>{
  if(!pgModule?.startsWith('/tmp/'))throw Error('Expected disposable local dependency.');
  const {PGlite}=await import(/* @vite-ignore */pathToFileURL(pgModule).href);
  const db=new PGlite();
  const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
  const base='explore_study_private', tables=['direct_csv_studies','direct_csv_batches'];
  const role='isolated_direct_csv_test';
  const owner={issuer:'https://abcdefghijklmnopqrst.supabase.co/auth/v1',subject:'efabfb99-a2bc-4657-a269-73a0b56172ac'};
  const other={...owner,subject:'802db84c-59ea-40c0-95b5-64a0d82ec88d'};
  const scope={subject:owner.subject,importId:'dd7d8e7f-4dbb-4849-8da3-b513137cac09'};
  const incomplete={...scope,importId:'2968e12b-0a5c-4409-838d-be6203596a24'};
  const pool={connect:async()=>({query:async(sql:string,values?:unknown[])=>{
    const result=await db.query(sql,values);return {rowCount:result.affectedRows??result.rows.length,rows:result.rows};},
    release(){},
  })};
  try {
    await db.exec(schema);
    await db.exec(`create role ${role} nosuperuser nobypassrls; grant usage on schema ${base} to ${role};`);
    for(const table of tables){
      const qualified=`${base}.${table}`;
      const where="owner_issuer=current_setting('explore.owner_issuer',true) and owner_subject=current_setting('explore.owner_subject',true)";
      await db.exec(`grant select,insert,update on ${qualified} to ${role}; create policy verify_scope on ${qualified} to ${role} using (${where}) with check (${where});`);
    }
    await db.exec(`set role ${role};`);
    let t=await openDirectCsvTransaction(pool,owner,incomplete,'incomplete',102);
    await t.append(0,[['discard']]);await t.rollback();
    expect(await reopenDirectCsvPage(pool,owner,incomplete.importId,0)).toBeNull();
    t=await openDirectCsvTransaction(pool,owner,scope,'example',102);
    await t.append(0,[['Alpha']]);await t.append(1,[['Café, Beta']]);
    const summary={header:['brand'],width:1,rowCount:2,fileSize:102,sha256:'a'.repeat(64)};
    expect(await t.commit(summary)).toBe(scope.importId);
    const altered=await openDirectCsvTransaction(pool,owner,scope,'example',102);
    await altered.append(0,[['Alpha']]);await altered.append(1,[['Café, Beta']]);
    await expect(altered.commit({...summary,sha256:'b'.repeat(64)})).rejects.toThrow('stored CSV changed');
    await altered.rollback();
    const retry=await openDirectCsvTransaction(pool,owner,scope,'example',102);
    await retry.append(0,[['Alpha']]);await retry.append(1,[['Café, Beta']]);
    expect(await retry.commit(summary)).toBe(scope.importId);
    expect(await reopenDirectCsvPage(pool,owner,scope.importId,0)).toMatchObject({rows:[['Alpha']],row_count:2,page_count:2});
    expect(await reopenDirectCsvPage(pool,owner,scope.importId,1)).toMatchObject({rows:[['Café, Beta']]});
    expect(await reopenDirectCsvPage(pool,other,scope.importId,0)).toBeNull();
    expect(await reopenDirectCsvPage(pool,owner,scope.importId,2)).toBeNull();
    await expect(openDirectCsvTransaction(pool,owner,scope,'example',103)).rejects.toThrow('already in use');
    const unrestricted=await db.query(`select count(*)::int as count from ${base}.direct_csv_studies`);
    expect(unrestricted.rows).toEqual([{count:0}]);
  } finally {await db.close();}
},35000);
