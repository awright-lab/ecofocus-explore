import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";
import { importDatasetBuffer } from "../../../src/features/data/datasetImportModel";
import { studyFrequency, studyFrequencyCsv } from "../../../src/features/serverStudyLibrary/studyFrequency";
import { localFrequencyReportApi } from "../../../shared/server/frequencyReportApi";
import { confirmFrequencyReport } from "../../../src/features/serverStudyLibrary/reportConfirmation";

const url="http://127.0.0.1:8888/.netlify/functions/alpha-frequency-report";
const report="467796a1-0fed-422d-b9d0-a9e3c774e928";
const aStudy="88e83673-8b03-403e-a23a-49f345d861e5";
const reportB="467796a1-0fed-422d-b9d0-a9e3c774e929";
const bStudy="bcaffe7c-909a-4a5b-b730-c1eed03064c1";
const fixtureCsv='brand,comment\nAlpha,first\nAlpha,second\n"Café, Inc",third\n,blank\n';
const body={id:report,studyId:aStudy,fieldIndex:0,fieldId:"brand"};
const owners={A:{issuer:"synthetic issuer A",subject:"synthetic subject"},B:{issuer:"synthetic issuer B",subject:"synthetic subject"}};
const identity=async (token:string)=>token==="fixture-a"?owners.A:token==="fixture-b"?owners.B:null;
function post(data:unknown, token="fixture-a") {
  return new Request(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(data)});
}
function get(q:string,token="fixture-a") {
  return new Request(url+"?"+q,{headers:{Authorization:"Bearer "+token}});
}

test("unmounted feature fails closed before any database or auth use outside the local QA origin",async()=>{
  let calls=0;
  const guarded=localFrequencyReportApi({ enabled:true, getIdentity:async()=>{calls++;return owners.A;},
    pool:{connect:async()=>{calls++;throw Error("no connection expected");}}});
  expect((await guarded(new Request(url.replace("http://127.0.0.1:8888","https://example.invalid")))).status).toBe(404);
  expect((await guarded(new Request(url.replace("http:","https:")))).status).toBe(404);
  expect((await guarded(new Request(url))).status).toBe(401);
  const off=localFrequencyReportApi({enabled:false,getIdentity:identity,pool:{connect:async()=>{calls++;throw Error("disabled");}}});
  expect((await off(post(body))).status).toBe(404);
  expect(calls).toBe(0);
});

describe("save confirmation",()=>{
  test("no receipt, non-JSON success, and mismatched acknowledgement never show saved",async()=>{
    for(const sender of [
      async()=>{throw Error("response lost");},
      async()=>new Response("not JSON",{status:200}),
      async()=>Response.json({...body,fieldIndex:1},{status:201}),
      async()=>new Response(null,{status:503}),
    ]) expect(await confirmFrequencyReport(body,sender,()=>true)).toEqual({status:"unconfirmed",reference:report});
    expect(await confirmFrequencyReport(body,async()=>Response.json(body),()=>true)).toEqual({status:"confirmed",report:body});
    expect(await confirmFrequencyReport(body,async()=>new Response(null,{status:409}),()=>true)).toEqual({status:"rejected"});
    let live=true;
    expect(await confirmFrequencyReport(body,async()=>{live=false;return Response.json(body);},()=>live)).toEqual({status:"session_changed"});
  });
});

const entry=process.env.EXPLORE_PGLITE_ENTRY;
test.skipIf(!entry)("fresh durable PostgreSQL reopen, isolation, retry and matching export from the saved definition",async()=>{
  if(!entry?.startsWith("/tmp/")) throw Error("Use a disposable local PGlite package.");
  const {PGlite}=await import(/* @vite-ignore */pathToFileURL(entry).href);
  const dir=await mkdtemp(join(tmpdir(),"explore-report-pg-"));
  let db=new PGlite(dir);
  const api=localFrequencyReportApi({enabled:true,getIdentity:identity,pool:{connect:async()=>({
    query:(sql:string,values?:unknown[])=>db.query(sql,values),release(){},
  })}});
  const fixture=await importDatasetBuffer(new TextEncoder().encode(fixtureCsv).buffer,"synthetic.csv");
  if(!fixture.dataset) throw Error("Missing local fixture.");
  const first={...body,fieldId:fixture.dataset.fields[0].id};
  const studyData={dataset:fixture.dataset};
  const second={...first,id:reportB,studyId:bStudy};
  try {
    await db.exec(`create schema explore_study_private;
      create table explore_study_private.owned_studies(id uuid primary key,owner_issuer text not null,owner_subject text not null,study jsonb not null,file_name text not null,file_bytes bytea not null);
      alter table explore_study_private.owned_studies enable row level security;`);
    await db.exec(await readFile(new URL("./fixture-report-schema.sql",import.meta.url),"utf8"));
    await db.exec(`create role alpha_fixture nosuperuser nobypassrls;
      grant usage on schema explore_study_private to alpha_fixture;
      grant select on explore_study_private.owned_studies to alpha_fixture;
      grant select,insert on explore_study_private.alpha_frequency_reports to alpha_fixture;`);
    for(const table of ["owned_studies","alpha_frequency_reports"]) {
      const guard="owner_issuer=current_setting('explore.report_issuer',true) AND owner_subject=current_setting('explore.report_subject',true)";
      await db.exec(`create policy alpha_scope on explore_study_private.${table} to alpha_fixture using (${guard}) with check (${guard})`);
    }
    for(const [id,owner] of [[aStudy,owners.A],[bStudy,owners.B]] as const)
      await db.query("insert into explore_study_private.owned_studies values ($1,$2,$3,$4,'synthetic.csv',$5)",[id,owner.issuer,owner.subject,studyData,Buffer.from(fixtureCsv)]);
    const unsupportedCsv="brand,comment\n"+Array.from({length:513},(_,i)=>`Brand ${i},fixture\n`).join("");
    const unsupported=await importDatasetBuffer(new TextEncoder().encode(unsupportedCsv).buffer,"unsupported.csv");
    if(!unsupported.dataset) throw Error("Missing unsupported fixture");
    const unsupportedId="88e83673-8b03-403e-a23a-49f345d861e6";
    await db.query("insert into explore_study_private.owned_studies values ($1,$2,$3,$4,'unsupported.csv',$5)",[unsupportedId,owners.A.issuer,owners.A.subject,{dataset:unsupported.dataset},Buffer.from(unsupportedCsv)]);
    await db.exec("set role alpha_fixture");
    const rejected=await api(post({...first,studyId:unsupportedId,fieldId:unsupported.dataset.fields[0].id}));
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({error:"Exact report frequencies are unavailable. No report was saved."});
    expect(await (await api(get("study="+unsupportedId))).json()).toEqual({reports:[]});
    expect((await api(post(first,"no-session"))).status).toBe(401);
    expect((await api(post({...first, rows:["no raw rows"]}))).status).toBe(400);
    expect((await api(post({...first, fieldIndex:1}))).status).toBe(404);
    expect((await api(post(first,"fixture-b"))).status).toBe(404);
    const save=await confirmFrequencyReport(first,async payload=>{
      expect((await api(post(payload))).status).toBe(201);
      throw Error("Synthetic lost acknowledgement after commit.");
    },()=>true);
    expect(save).toEqual({status:"unconfirmed",reference:report});
    expect(await confirmFrequencyReport(first,payload=>api(post(payload)),()=>true)).toEqual({status:"confirmed",report:first});
    expect(await confirmFrequencyReport(second,payload=>api(post(payload,"fixture-b")),()=>true)).toEqual({status:"confirmed",report:second});
    await db.close();
    db=new PGlite(dir);
    await db.exec("set role alpha_fixture");
    expect((await api(get("id="+report,"fixture-b"))).status).toBe(404);
    expect((await api(get("id="+reportB))).status).toBe(404);
    expect(await (await api(get("id="+reportB,"fixture-b"))).json()).toEqual(second);
    expect(await (await api(get("study="+aStudy,"fixture-b"))).json()).toEqual({reports:[]});
    const owned=await (await api(get("study="+aStudy))).json();
    expect(owned).toEqual({reports:[first]});
    const reopened=await (await api(get("id="+report))).json();
    expect(reopened).toEqual(first);
    await db.exec("begin");
    await db.query("select set_config('explore.report_issuer',$1,true),set_config('explore.report_subject',$2,true)",[owners.A.issuer,owners.A.subject]);
    const {rows:[study]}=await db.query("select study from explore_study_private.owned_studies where id=$1 and owner_issuer=$2 and owner_subject=$3",[reopened.studyId,owners.A.issuer,owners.A.subject]);
    await db.exec("commit");
    const known=studyFrequency(study.study.dataset,reopened.fieldIndex)!;
    expect(known).toMatchObject({total:4,answered:3,blank:1});
    expect(studyFrequencyCsv(known,"brand")).toContain('"Café, Inc",1,3,1,33.3');
    expect((await api(post({...first,fieldIndex:1,fieldId:fixture.dataset.fields[1].id}))).status).toBe(409);
    expect((await db.query("select count(*)::int as count from explore_study_private.alpha_frequency_reports")).rows).toEqual([{count:0}]);
    await db.exec("reset role");
    const persisted=(await db.query("select to_jsonb(r) as record from explore_study_private.alpha_frequency_reports r")).rows;
    expect(persisted).toHaveLength(2);
    const stored=persisted[0].record;
    expect(Object.keys(stored).sort()).toEqual(["created_at","field_id","field_index","id","owner_issuer","owner_subject","source_revision","study_id"]);
    await db.query("update explore_study_private.owned_studies set study=jsonb_set(study,'{dataset,title}','\"changed\"') where id=$1",[aStudy]);
    await db.exec("set role alpha_fixture");
    expect((await api(get("id="+report))).status).toBe(409);
    expect(await (await api(get("study="+aStudy))).json()).toEqual({reports:[]});
  } finally {await db.close(); await rm(dir,{recursive:true,force:true});}
},35_000);
