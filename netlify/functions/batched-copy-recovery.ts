// Local loopback opt-in only. Caller has already authenticated the owner.
// An absent, unauthorized or expired operation yields the same null result.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function lookupBatchedCopy(pool:{query:(sql:string,args:unknown[])=>Promise<{rows:{id:string}[]}>}, owner:{issuer:string;subject:string}, operationKey:string):Promise<{id:string|null}> {
 if(!uuid.test(operationKey)) throw new RangeError('Invalid copy recovery key.');
 const result=await pool.query(`select r.copy_id as id from explore_study_private.batched_copy_receipts r join explore_study_private.resumable_studies s on s.id=r.copy_id and s.owner_issuer=r.owner_issuer and s.owner_subject=r.owner_subject where r.owner_issuer=$1 and r.owner_subject=$2 and r.operation_key=$3::uuid and r.created_at >= now() - interval '15 minutes' limit 2`,[owner.issuer,owner.subject,operationKey]);
 if(result.rows.length>1)throw new Error('Invalid copy receipt.');
 return {id:result.rows[0]?.id??null};
}
