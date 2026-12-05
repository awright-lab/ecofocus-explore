// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:5173/"}
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Blob as NodeBlob } from "node:buffer";
import { webcrypto, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, vi } from "vitest";
import { ServerStudyLibrary } from "../../../src/features/serverStudyLibrary/ServerStudyLibrary";
import { importDatasetBuffer } from "../../../src/features/data/datasetImportModel";
import { localFrequencyReportApi } from "../../../shared/server/frequencyReportApi";

const auth=vi.hoisted(()=>({
  account:"alpha-a",revision:"1", issuer:"http://127.0.0.1:54329/auth",
  reportDev:false,
}));
vi.mock("../../../src/features/sessionAdapter/sessionAdapter",async get=>{
  const actual=await get<typeof import("../../../src/features/sessionAdapter/sessionAdapter")>();
  return {...actual, isServerStudyLibraryMode:()=>true,
    activeIdentity:()=>({issuer:auth.issuer,subject:auth.account,revision:auth.revision}),
    injectedSessionAdapter:()=>({getAccessToken:async()=>auth.account}),
  };
});
vi.mock("../../../src/features/serverStudyLibrary/localFrequencyReports",async get=>{
  const actual=await get<typeof import("../../../src/features/serverStudyLibrary/localFrequencyReports")>();
  return {...actual,isFrequencyReportMode:()=>auth.reportDev};
});
const file='brand,note\nAlpha,first\nAlpha,second\n"Café, Inc",third\n,blank answer\n';
const studyIds={"alpha-a":"0bb14433-7bf1-4f39-929b-90929e7c71c4","alpha-b":"df791de5-fd5c-487f-8349-65dffc089458"};
const pagedId="52b64cd1-fd53-4324-847e-45d6bed59664";
const entry=process.env.EXPLORE_PGLITE_ENTRY;

test.skipIf(!entry)("signed-in study buttons retry uncertain save, reopen a stored report and export the same summary in a fresh session",async()=>{
  if(!entry?.startsWith("/tmp/"))throw Error("Expected disposable PGlite.");
  const {PGlite}=await import(/* @vite-ignore */pathToFileURL(entry).href);
  const dir=await mkdtemp(join(tmpdir(),"explore-ui-alpha-pg-"));
  let db=new PGlite(dir);
  let lost=true;let createCount=0;let reportRequests=0;const uploads:string[]=[];
  const api=localFrequencyReportApi({enabled:true,getIdentity:async token=>["alpha-a","alpha-b"].includes(token)?{issuer:auth.issuer,subject:token}:null,
    pool:{connect:async()=>({query:(sql:string,params?:unknown[])=>db.query(sql,params),release(){}})}});
  const fixture=await importDatasetBuffer(new TextEncoder().encode(file).buffer,"Alpha study.csv");
  if(!fixture.dataset)throw Error("Missing synthetic dataset.");
  expect(fixture.dataset.id).not.toBe(studyIds["alpha-a"]);
  const dataset=fixture.dataset;
  const csvB="brand,note\nOnly B,independent fixture\n";
  const other=await importDatasetBuffer(new TextEncoder().encode(csvB).buffer,"Other study.csv");
  if(!other.dataset)throw Error("Missing second fixture.");
  const datasets={"alpha-a":dataset,"alpha-b":other.dataset};
  await db.exec(`create schema explore_study_private;
    create table explore_study_private.owned_studies(id uuid primary key,owner_issuer text not null,owner_subject text not null,study jsonb not null,file_name text not null,file_bytes bytea not null);
    alter table explore_study_private.owned_studies enable row level security;`);
  await db.exec(await readFile(join(process.cwd(),"docs/validation/alpha-study-report/fixture-report-schema.sql"),"utf8"));
  await db.exec(`create role alpha_fixture nosuperuser nobypassrls;
    grant usage on schema explore_study_private to alpha_fixture;
    grant select on explore_study_private.owned_studies to alpha_fixture;
    grant select,insert on explore_study_private.alpha_frequency_reports to alpha_fixture;`);
  for(const table of ["owned_studies","alpha_frequency_reports"]) {
    const owner="owner_issuer=current_setting('explore.report_issuer',true) AND owner_subject=current_setting('explore.report_subject',true)";
    await db.exec(`create policy alpha_scope on explore_study_private.${table} to alpha_fixture using (${owner}) with check (${owner})`);
  }
  for(const [name,id] of Object.entries(studyIds))
    await db.query("insert into explore_study_private.owned_studies values ($1,$2,$3,$4,'fixture.csv',convert_to($5,'UTF8'))",[id,auth.issuer,name,{dataset:datasets[name as keyof typeof datasets]},name==="alpha-a"?file:csvB]);
  await db.exec("set role alpha_fixture");
  auth.account="alpha-a";auth.revision="1";auth.reportDev=false;
  vi.stubEnv("VITE_ALPHA_FREQUENCY_REPORTS","1");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("crypto",{subtle:webcrypto.subtle,randomUUID});
  const nativeURL=URL, nativeRequest=Request;
  const exports: NodeBlob[]=[];
  vi.stubGlobal("Blob",NodeBlob);
  vi.stubGlobal("URL",class extends nativeURL{
    static createObjectURL(blob:unknown){if(!(blob instanceof NodeBlob))throw Error("Expected CSV");exports.push(blob);return "blob:fixture";}
    static revokeObjectURL(){}
  });
  const clickAnchor=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});
  vi.stubGlobal("fetch",vi.fn(async(input:string,init?:RequestInit)=>{
    const req=new nativeRequest("http://127.0.0.1:5173"+input,init);
    const owner=req.headers.get("authorization")?.slice(7) as keyof typeof studyIds;
    if(!studyIds[owner])return new Response(null,{status:401});
    const url=new nativeURL(req.url);
    if(url.pathname==="/.netlify/functions/alpha-frequency-report"){
      reportRequests++;
      const body=req.method==="POST"?await req.clone().json():null;
      if(body)uploads.push(body.id);
      const result=await api(req);
      if(result.status===201){createCount++;if(lost){lost=false;throw Error("Lost acknowledgement after durable save.");}}
      return result;
    }
    if(url.searchParams.has("list"))return Response.json({studies:[{id:studyIds[owner],title:owner==="alpha-a"?"Study A":"Study B"},...(owner==="alpha-a"?[{id:pagedId,title:"Paged fixture"}]:[])],nextCursor:null});
    if(owner==="alpha-a" && url.searchParams.get("id")===pagedId) {
      const page=Number(url.searchParams.get("page")??0);
      return Response.json({id:pagedId,kind:"paged",title:"Paged fixture",rowCount:2,headers:["brand"],page,pageCount:2,start:page,rows:[[page?"Second-page brand":"First-page brand"]]});
    }
    if(url.searchParams.get("id")===studyIds[owner])return Response.json({id:studyIds[owner],study:{dataset:datasets[owner]}});
    return new Response(null,{status:404});
  }));
  const node=document.createElement("div");document.body.append(node);
  let root=createRoot(node);
  const find=(text:string)=>Array.from(node.querySelectorAll("button")).find(b=>b.textContent?.trim()===text);
  const until=async (fn:()=>boolean)=>vi.waitFor(async()=>{await act(async()=>{await new Promise(r=>setTimeout(r,10));});expect(fn(),node.textContent??"").toBe(true);},{timeout:6500});
  const click=async (text:string)=>{await until(()=>!!find(text)&&!find(text)!.disabled);await act(async()=>find(text)!.click());};
  const mount=async (name:string)=>{await act(async()=>root.render(<ServerStudyLibrary refresh={0}/>));await click("Open "+name);await until(()=>!!node.querySelector('[aria-label="Study frequency analysis"]'));};
  const swap=async (account:string,rev:string,name:string)=>{
    await act(async()=>root.unmount());auth.account=account;auth.revision=rev;
    root=createRoot(node);await mount(name);
  };
  try{
    await mount("Study A");
    expect(find("Save frequency report")).toBeUndefined();
    auth.reportDev=true;await swap("alpha-a","2","Study A");
    const choose=node.querySelector<HTMLSelectElement>('[aria-label="Study frequency analysis"] select')!;
    await act(async()=>{choose.value="0";choose.dispatchEvent(new Event("change",{bubbles:true}));});
    const real=await vi.importActual<typeof import("../../../src/features/serverStudyLibrary/localFrequencyReports")>("../../../src/features/serverStudyLibrary/localFrequencyReports");
    expect(real.isLocalFrequencyReportMode(),window.location.href).toBe(true);
    await click("Save frequency report");
    await until(()=>node.textContent!.includes("Save not confirmed."));
    expect(node.textContent).not.toContain("Report saved.");
    expect(uploads).toHaveLength(1);
    expect(createCount).toBe(1);
    await click("Retry same report");
    await until(()=>node.textContent!.includes("Report saved."));
    expect(new Set(uploads).size).toBe(1);
    expect(createCount).toBe(1);
    await db.close();db=new PGlite(dir);await db.exec("set role alpha_fixture");
    await swap("alpha-b","3","Study B");
    expect(node.textContent).toContain("Only B");
    expect(node.textContent).not.toContain("Café, Inc");
    await click("Load saved frequency reports");
    await until(()=>node.textContent!.includes("No saved reports for this study."));
    expect(find("Reopen report 1 (column 1)")).toBeUndefined();
    await swap("alpha-a","4","Study A");
    expect(node.querySelector("table[aria-label$='frequency table']")).toBeNull();
    await click("Load saved frequency reports");
    await click("Reopen report 1 (column 1)");
    await until(()=>node.textContent!.includes("Saved report reopened."));
    const table=node.querySelector("table[aria-label$='frequency table']")!;
    expect(Array.from(table.querySelectorAll("tbody tr"),r=>r.textContent)).toEqual(["Alpha266.7%","Café, Inc133.3%","Blank responses1Not included"]);
    expect(Array.from(node.querySelectorAll(".frequency-chart-label"),el=>el.textContent)).toEqual(["Alpha","Café, Inc"]);
    await click("Download frequency CSV");
    expect(clickAnchor).toHaveBeenCalledOnce();
    expect(await exports[0].text()).toContain('"Café, Inc",1,3,1,33.3');
    const requestsBeforePaging=reportRequests;
    await click("Open Paged fixture");
    await until(()=>node.textContent!.includes("First-page brand"));
    expect(find("Save frequency report")).toBeUndefined();
    expect(find("Load saved frequency reports")).toBeUndefined();
    expect(node.textContent).toContain("report saving are not connected");
    await click("Next page");
    await until(()=>node.textContent!.includes("Second-page brand"));
    expect(node.textContent).not.toContain("First-page brand");
    expect(find("Save frequency report")).toBeUndefined();
    expect(find("Download frequency CSV")).toBeUndefined();
    expect(reportRequests).toBe(requestsBeforePaging);
  }finally{
    await act(async()=>root.unmount());node.remove();clickAnchor.mockRestore();vi.unstubAllGlobals();vi.unstubAllEnvs();
    await db.close();await rm(dir,{recursive:true,force:true});auth.reportDev=false;
  }
},35_000);
