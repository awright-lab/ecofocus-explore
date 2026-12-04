import { studyFrequency } from "../../src/features/serverStudyLibrary/studyFrequency";
import type { ImportedDatasetRecord } from "../types/dashboard";
/** Shared frequency-report service. Transport adapters must enforce their own access boundary. */
type Identity = { issuer: string; subject: string };
type Query = { rows: Array<Record<string, unknown>> };
type Lease = { query(sql: string, values?: unknown[]): Promise<Query>; release(discard?: boolean): void };
type Pool = { connect(): Promise<Lease> };
type VerifiedIdentity = (token: string) => Promise<Identity | null>;

const localSource = {table:"explore_study_private.owned_studies",size:"octet_length(s.file_bytes)"};
const privateSource = {table:"explore_study_private.frequency_report_sources",size:"s.file_size"};
type Source = typeof localSource;
const reports = "explore_study_private.alpha_frequency_reports";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const revision = "encode(sha256(convert_to(s.study::text, 'UTF8')), 'hex')";
const reply = (status: number, data: unknown) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const unavailable = () => reply(503, { error: "Report service unavailable." });
const notFound = () => reply(404, { error: "Report or source study not found." });
export const frequencyReportPath = "/.netlify/functions/alpha-frequency-report";

type Input = { id: string; studyId: string; fieldIndex: number; fieldId: string };
function inputFor(value: unknown): Input | null {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).sort().join("|") !== "fieldId|fieldIndex|id|studyId") return null;
  const candidate=value as Record<string,unknown>;
  const { id, studyId, fieldIndex, fieldId }=candidate;
  return typeof id==="string" && uuid.test(id) && typeof studyId==="string" && uuid.test(studyId) &&
    typeof fieldIndex==="number" && Number.isSafeInteger(fieldIndex) && fieldIndex>=0 && fieldIndex<5000 &&
    typeof fieldId==="string" && fieldId.trim()!=="" && Buffer.byteLength(fieldId)<=256
    ? { id:id.toLowerCase(),studyId:studyId.toLowerCase(),fieldIndex,fieldId } : null;
}

async function readMetadata(request: Request): Promise<Input | null> {
  if (!/^application\/json(?:\s*;.*)?$/i.test(request.headers.get("content-type")??"") || !request.body) return null;
  const reader=request.body.getReader();
  const parts: Uint8Array[]=[];
  let bytes=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>2048) { await reader.cancel(); return null; }
      parts.push(value);
    }
    return inputFor(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts,bytes))));
  } catch { return null; } finally { reader.releaseLock(); }
}

async function scoped<T>(pool: Pool, owner: Identity, run: (db: Lease) => Promise<T>) {
  const db=await pool.connect();
  let discard=false;
  try {
    await db.query("begin");
    await db.query("select set_config('explore.report_issuer',$1,true),set_config('explore.report_subject',$2,true)",[owner.issuer,owner.subject]);
    const result=await run(db);
    await db.query("commit");
    return result;
  } catch(error) {
    try { await db.query("rollback"); } catch { discard=true; }
    throw error;
  } finally { db.release(discard); }
}

const fields = "r.id, r.study_id AS \"studyId\", r.field_index AS \"fieldIndex\", r.field_id AS \"fieldId\"";

async function save(db: Lease, owner: Identity, body: Input, sourceConfig:Source) {
  // Check the exact summary before acknowledging a report. Repeat the
  // revision predicate at insertion so a changed source cannot slip between
  // the availability check and the durable definition write.
  const sourceArgs=[owner.issuer,owner.subject,body.studyId,body.fieldIndex,body.fieldId];
  const eligible = `s.owner_issuer=$1 and s.owner_subject=$2 and s.id=$3::uuid
      and lower(s.file_name) like '%.csv' and ${sourceConfig.size} between 1 and 65536
      and octet_length(s.study::text)<=262144 and s.study->'dataset'->>'fileType'='csv'
      and case when jsonb_typeof(s.study#>'{dataset,rows}')='array'
        then jsonb_array_length(s.study#>'{dataset,rows}') between 1 and 50000
          and s.study#>'{dataset,rowCount}'=to_jsonb(jsonb_array_length(s.study#>'{dataset,rows}'))
        else false end
      and jsonb_typeof(s.study->'dataset'->'fields'->$4::integer->'id')='string'
      and s.study->'dataset'->'fields'->$4::integer->>'id'=$5
      and jsonb_typeof(s.study->'dataset'->'fields'->$4::integer->'sourceColumn')='string'
      and s.study->'dataset'->'fields'->$4::integer->>'sourceColumn' <> ''`;
  const checked=await db.query(`select s.study->'dataset' as dataset, ${revision} as source_revision
    from ${sourceConfig.table} s where ${eligible}`,sourceArgs);
  const source=checked.rows[0];
  if(!source) return notFound();
  const summary=studyFrequency(source.dataset as ImportedDatasetRecord,body.fieldIndex);
  if(!summary?.distribution.available)
    return reply(409,{error:"Exact report frequencies are unavailable. No report was saved."});
  const result=await db.query(`insert into ${reports} as r
    (owner_issuer,owner_subject,id,study_id,field_index,field_id,source_revision)
    select $1,$2,$6::uuid,s.id,$4::integer,$5,${revision} from ${sourceConfig.table} s
    where ${eligible} and ${revision}=$7
    on conflict (owner_issuer,owner_subject,id) do nothing returning ${fields}`, [...sourceArgs,body.id,source.source_revision]);
  if(result.rows.length) return reply(201,result.rows[0]);
  const prior=await db.query(`select ${fields}, r.source_revision=${revision} as unchanged
    from ${reports} r join ${sourceConfig.table} s on
    (s.owner_issuer,s.owner_subject,s.id)=(r.owner_issuer,r.owner_subject,r.study_id)
    where r.owner_issuer=$1 and r.owner_subject=$2 and r.id=$3::uuid`, [owner.issuer,owner.subject,body.id]);
  const saved=prior.rows[0];
  if(!saved) return reply(409,{error:"The source study changed before the report was saved."});
  if(saved.studyId!==body.studyId||saved.fieldIndex!==body.fieldIndex||saved.fieldId!==body.fieldId||saved.unchanged!==true)
    return reply(409,{error:"The save reference or source changed. The original report was not overwritten."});
  const { unchanged: _checked, ...ack }=saved;
  return reply(200,ack);
}

async function reopen(db: Lease, owner: Identity, id: string, sourceConfig:Source, view = false) {
  const found=await db.query(`select ${fields}, r.source_revision=${revision} as unchanged
    ${view ? ", CASE WHEN octet_length(s.study::text)<=262144 THEN s.study->'dataset' END AS dataset" : ""}
    from ${reports} r join ${sourceConfig.table} s on
    (s.owner_issuer,s.owner_subject,s.id)=(r.owner_issuer,r.owner_subject,r.study_id)
    where r.owner_issuer=$1 and r.owner_subject=$2 and r.id=$3::uuid`, [owner.issuer,owner.subject,id]);
  if(!found.rows.length) return notFound();
  const { unchanged, dataset, ...definition }=found.rows[0];
  if(unchanged!==true) return reply(409,{error:"The source study changed. This report was not opened."});
  if (!view) return reply(200,definition);
  const source=dataset as ImportedDatasetRecord | undefined;
  const index=definition.fieldIndex as number;
  const field=source?.fields?.[index];
  if (!source || !field || field.id!==definition.fieldId) return notFound();
  const summary=studyFrequency(source,index);
  if (!summary?.distribution.available) return reply(409,{error:"Exact report frequencies are unavailable."});
  const candidate=typeof field.label==="string" ? field.label.trim() : "";
  const fieldLabel=candidate && Buffer.byteLength(candidate)<=256 ? candidate : "Column "+(index+1);
  return reply(200,{report:definition,fieldLabel,summary});
}

async function list(db: Lease, owner: Identity, study: string, sourceConfig:Source) {
  const found=await db.query(`select ${fields}
    from ${reports} r join ${sourceConfig.table} s on
    (s.owner_issuer,s.owner_subject,s.id)=(r.owner_issuer,r.owner_subject,r.study_id)
    where r.owner_issuer=$1 and r.owner_subject=$2 and r.study_id=$3::uuid
      and r.source_revision=${revision}
    order by r.created_at desc,r.id limit 20`, [owner.issuer,owner.subject,study]);
  return reply(200,{reports:found.rows});
}

type ReportDependencies = {pool:Pool;getIdentity:VerifiedIdentity;enabled:boolean};

/** Hosted calls must first pass Netlify's explicit, private preview adapter. */
export function privateFrequencyReportApi(dependencies:ReportDependencies) {
  return frequencyReportApi(dependencies,privateSource,(url)=>url.protocol==="https:");
}

export function localFrequencyReportApi(dependencies:ReportDependencies) {
  return frequencyReportApi(dependencies,localSource,(url)=>
    url.protocol==="http:" && ["127.0.0.1","localhost","[::1]"].includes(url.hostname));
}

function frequencyReportApi({pool,getIdentity,enabled}:ReportDependencies,source:Source,allowedOrigin:(url:URL)=>boolean) {
  return async (request: Request): Promise<Response> => {
    const url=new URL(request.url);
    if (!enabled || !allowedOrigin(url) || url.pathname!==frequencyReportPath)
      return notFound();
    const bearer=request.headers.get("Authorization");
    if(!bearer?.startsWith("Bearer ") || bearer.length<8 || bearer.length>8199)
      return reply(401,{error:"Sign in required."});
    try {
      const owner=await getIdentity(bearer.slice(7));
      if(!owner || !owner.issuer || !owner.subject || owner.issuer.length>255 || owner.subject.length>255)
        return reply(401,{error:"Sign in required."});
      if(request.method==="POST" && !url.search) {
        const value=await readMetadata(request);
        return value ? await scoped(pool,owner,db=>save(db,owner,value,source)) : reply(400,{error:"Invalid report definition."});
      }
      if(request.method==="GET" && [...url.searchParams].length===2 && url.searchParams.get("view")==="1") {
        const id=url.searchParams.get("id");
        if (id && uuid.test(id)) return await scoped(pool,owner,db=>reopen(db,owner,id,source,true));
      }
      if(request.method==="GET" && [...url.searchParams].length===1) {
        const id=url.searchParams.get("id");
        const study=url.searchParams.get("study");
        if(id && uuid.test(id)) return await scoped(pool,owner,db=>reopen(db,owner,id,source));
        if(study && uuid.test(study)) return await scoped(pool,owner,db=>list(db,owner,study,source));
      }
      return reply(400,{error:"Invalid report request."});
    } catch { return unavailable(); }
  };
}
