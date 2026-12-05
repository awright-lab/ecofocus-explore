// Local-only, bounded metadata foundation. Caller must enforce the local opt-in
// gate and authenticate the owner. This is not complete revision history or a
// backup of source rows; old and copied studies are never implicitly backfilled.
import { randomUUID } from 'node:crypto';

type Owner = {issuer:string;subject:string};
type Queryable = {query:(sql:string,args:unknown[])=>Promise<{rows:any[];rowCount?:number|null}>};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type BatchedHistory = {studyId:string;status:'available'|'not_recorded';revisions:{id:string;label:'Initial revision';createdAt:string;rowCount:number}[]};

/** Call inside the existing finalization transaction after all batches are written. */
export async function recordInitialRevision(client:Queryable,owner:Owner,studyId:string,rowCount:number):Promise<void> {
 if(!uuid.test(studyId)||!Number.isSafeInteger(rowCount)||rowCount<1||rowCount>1_000_000)throw Error('Invalid initial revision.');
 const result=await client.query(`insert into explore_study_private.batched_study_revisions(study_id,revision_id,label,row_count)
 select s.id,$4::uuid,'Initial revision',$5::int from explore_study_private.resumable_studies s
 where s.id=$1::uuid and s.owner_issuer=$2 and s.owner_subject=$3 and s.study->>'batchedCsv'='true' and s.study->>'rowCount'=$6
 returning revision_id`,[studyId,owner.issuer,owner.subject,randomUUID(),rowCount,String(rowCount)]);
 if(result.rows.length!==1)throw Error('Initial revision could not be recorded.');
}

/** Returns no data for a missing, unowned or non-batched study. */
export async function readBatchedHistory(pool:Queryable,owner:Owner,studyId:string):Promise<BatchedHistory|null> {
 if(!uuid.test(studyId))throw new RangeError('Invalid study ID.');
 const result=await pool.query(`select r.revision_id::text as revision_id,r.label,r.row_count,
 to_char(r.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
 s.study->>'rowCount' as expected_rows
 from explore_study_private.resumable_studies s
 left join explore_study_private.batched_study_revisions r on r.study_id=s.id
 where s.id=$1::uuid and s.owner_issuer=$2 and s.owner_subject=$3 and s.study->>'batchedCsv'='true'`,[studyId,owner.issuer,owner.subject]);
 if(!result.rows.length)return null;
 if(result.rows.length!==1)throw Error('Invalid study history.');
 const row=result.rows[0];
 if(row.revision_id===null) return {studyId,status:'not_recorded',revisions:[]};
 if(typeof row.revision_id!=='string'||!uuid.test(row.revision_id)||row.label!=='Initial revision'||typeof row.created_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.created_at)||!Number.isFinite(Date.parse(row.created_at))||!Number.isSafeInteger(row.row_count)||row.row_count<1||row.row_count>1_000_000||String(row.row_count)!==row.expected_rows)throw Error('Invalid study history.');
 return {studyId,status:'available',revisions:[{id:row.revision_id,label:'Initial revision',createdAt:row.created_at,rowCount:row.row_count}]};
}
