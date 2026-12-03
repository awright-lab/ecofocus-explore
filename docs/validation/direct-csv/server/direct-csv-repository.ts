/** Dormant persistence adapter for the separate direct Storage prototype. */
import {directCsvLimit,directCsvObject,type DirectCsvScope} from '../../../../shared/durableCsv/directStorageTus';
import type {DirectCsvTransaction} from '../../../../shared/durableCsv/finalizeDirectCsv';
type Owner={issuer:string;subject:string};
type PoolClient={
  query(sql:string, values?:unknown[]):Promise<{rowCount:number|null;rows:Array<Record<string,unknown>>}>;
  release(discard?:boolean):void;
};
type Pool={connect():Promise<PoolClient>};
const studies='explore_study_private.direct_csv_studies';
const batches='explore_study_private.direct_csv_batches';
function ownerArgs(owner:Owner,scope:DirectCsvScope) {
  if(owner.subject!==scope.subject || !/^https:\/\/[a-z]{20}\.supabase\.co\/auth\/v1$/.test(owner.issuer)) throw new Error('Invalid authenticated study owner.');
  directCsvObject(scope);
  return [owner.issuer,owner.subject,scope.importId];
}
async function createScope(client:PoolClient, owner:Owner) {
  await client.query('begin');
  await client.query("select set_config('explore.owner_issuer',$1,true), set_config('explore.owner_subject',$2,true)",[owner.issuer,owner.subject]);
}
export async function openDirectCsvTransaction(pool:Pool,owner:Owner,scope:DirectCsvScope,title:string,expectedBytes:number):Promise<DirectCsvTransaction> {
  const ids=ownerArgs(owner,scope);
  const name=title.trim();
  if(!name || name.length>200 || !Number.isSafeInteger(expectedBytes)||expectedBytes<1||expectedBytes>directCsvLimit)throw new Error('Invalid study request.');
  const client=await pool.connect();
  let finished=false,pages=0,total=0;
  const rollback=async()=>{
    if(!finished){
      finished=true;
      try {await client.query('rollback');client.release();}
      catch(error){client.release(true);throw error;}
    }
  };
  try {
    await createScope(client,owner);
    // Insertion takes the unique-key lock, so a concurrent retry cannot write a second study.
    const inserted=await client.query(`insert into ${studies}(owner_issuer,owner_subject,import_id,title,file_size)
      values ($1,$2,$3,$4,$5) on conflict do nothing returning import_id`,[...ids,name,expectedBytes]);
    const created=inserted.rowCount===1;
    let previousDigest:unknown;
    if(!created) {
      const retry=await client.query(`select file_size,title,file_sha256 from ${studies} where owner_issuer=$1 and owner_subject=$2 and import_id=$3 and published`,ids);
      if(retry.rows.length!==1||retry.rows[0].file_size!==expectedBytes||retry.rows[0].title!==name)throw new Error('Study import is already in use.');
      previousDigest=retry.rows[0].file_sha256;
    }
    return {
      append:async(page,rows)=>{
        if(finished||page!==pages||!rows.length||rows.length>100)throw new Error('Invalid study page.');
        const json=JSON.stringify(rows);
        if(Buffer.byteLength(json)>256*1024)throw new Error('Study page is too large.');
        if(created) await client.query(`insert into ${batches}(owner_issuer,owner_subject,import_id,page,rows)
          values ($1,$2,$3,$4,$5::jsonb)`,[...ids,page,json]);
        total+=rows.length;pages++;
      },
      commit:async info=>{
        if(finished||!pages||total!==info.rowCount||info.fileSize!==expectedBytes||!/^([a-f0-9]{64})$/.test(info.sha256))throw new Error('Incomplete study import.');
        if(!created&&previousDigest!==info.sha256)throw new Error('The stored CSV changed after import.');
        if(created) {
          const done=await client.query(`update ${studies} set published=true,header=$4::jsonb,width=$5,row_count=$6,page_count=$7,file_sha256=$8
            where owner_issuer=$1 and owner_subject=$2 and import_id=$3 and not published`,[...ids,JSON.stringify(info.header),info.width,total,pages,info.sha256]);
          if(done.rowCount!==1)throw new Error('Could not publish study.');
        }
        await client.query('commit');finished=true;client.release();return scope.importId;
      },
      rollback,
    };
  } catch(error){await rollback();throw error;}
}
export async function reopenDirectCsvPage(pool:Pool,owner:Owner,importId:string,page:number) {
  const ids=ownerArgs(owner,{subject:owner.subject,importId});
  if(!Number.isSafeInteger(page)||page<0||page>=100000)throw new Error('Invalid saved page.');
  const client=await pool.connect();
  let failed=false;
  try {
    await createScope(client,owner);
    const result=await client.query(`select s.title,s.header,s.width,s.row_count,s.page_count,b.rows
      from ${studies} s join ${batches} b using (owner_issuer,owner_subject,import_id)
      where s.owner_issuer=$1 and s.owner_subject=$2 and s.import_id=$3 and s.published and b.page=$4`,[...ids,page]);
    await client.query('commit');
    return result.rows[0]??null;
  } catch(error){
    try{await client.query('rollback');}catch{failed=true;}
    throw error;
  } finally {client.release(failed);}
}

export async function listDirectCsvStudies(pool:Pool,owner:Owner) {
  const ids=ownerArgs(owner,{subject:owner.subject,importId:'00000000-0000-0000-0000-000000000000'});
  const client=await pool.connect();
  let failed=false;
  try{
    await createScope(client,owner);
    const result=await client.query(`select import_id as id,title,row_count from ${studies}
      where owner_issuer=$1 and owner_subject=$2 and published order by created_at desc,import_id limit 20`,ids.slice(0,2));
    await client.query('commit');
    return result.rows;
  }catch(error){try{await client.query('rollback');}catch{failed=true;}throw error;}
  finally{client.release(failed);}
}
