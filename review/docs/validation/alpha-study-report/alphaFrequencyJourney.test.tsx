// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:5173/"}
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Blob as NodeBlob, File } from "node:buffer";
import { webcrypto, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, vi } from "vitest";
import { ServerStudyLibrary } from "../../../src/features/serverStudyLibrary/ServerStudyLibrary";
import { importDatasetBuffer } from "../../../src/features/data/datasetImportModel";
import { localFrequencyReportApi } from "./frequency-report";
import { LocalCsvImportDialog } from "../../../src/features/workspace/LocalCsvImportDialog";
import { saveServerStudy } from "../../../src/features/serverStudyLibrary/serverStudyLibrary";
import { alphaStudyPreviewApi } from "./fresh-study-preview";
import { freshStudyFixtures } from "./fresh-study-fixtures";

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
  return {...actual,isLocalFrequencyReportMode:()=>auth.reportDev};
});
vi.mock("../../../src/features/data/localCsvImportJob",()=>({
  runLocalCsvImport: async (file: File)=>{
    const result=await importDatasetBuffer(await file.arrayBuffer(),file.name);
    if(!result.dataset)throw Error("Invalid synthetic CSV.");
    return result.dataset;
  },runLocalSavImport:vi.fn(),
}));
const subjects=["alpha-a","alpha-b"];
const studyA=freshStudyFixtures[0].fileName.slice(0,-4);
const studyB=freshStudyFixtures[1].fileName.slice(0,-4);
const entry=process.env.EXPLORE_PGLITE_ENTRY;

test.skipIf(!entry)("two fresh synthetic CSV imports lead to owner-scoped saved reports, reopen and matching export",async()=>{
  if(!entry?.startsWith("/tmp/"))throw Error("Expected disposable PGlite.");
  const {PGlite}=await import(/* @vite-ignore */pathToFileURL(entry).href);
  const dir=await mkdtemp(join(tmpdir(),"explore-ui-alpha-pg-"));
  let db=new PGlite(dir);
  let lost=true;let createCount=0;const uploads:string[]=[];
  const getIdentity=async (token:string)=>subjects.includes(token)?{issuer:auth.issuer,subject:token}:null;
  const pool={connect:async()=>({query:(sql:string,params?:unknown[])=>db.query(sql,params),release(){}})};
  const api=localFrequencyReportApi({enabled:true,getIdentity,pool});
  const studies=alphaStudyPreviewApi({pool,getIdentity,subjectOrder:subjects,allowFreshImport:true});
  const closedStudies=alphaStudyPreviewApi({pool,getIdentity,subjectOrder:subjects,allowFreshImport:false});
  await db.exec(`create schema explore_study_private;
    create table explore_study_private.owned_studies(id uuid primary key,owner_issuer text not null,owner_subject text not null,
      title text not null,study jsonb not null,file_name text not null,file_bytes bytea not null,save_request_key uuid,save_request_hash text,
      updated_at timestamptz not null default now(),created_at timestamptz not null default now());
    alter table explore_study_private.owned_studies enable row level security;`);
  await db.exec(await readFile(join(process.cwd(),"docs/validation/alpha-study-report/fixture-report-schema.sql"),"utf8"));
  await db.exec(`create role alpha_fixture nosuperuser nobypassrls;
    grant usage on schema explore_study_private to alpha_fixture;
    grant select,insert on explore_study_private.owned_studies to alpha_fixture;
    grant select,insert on explore_study_private.alpha_frequency_reports to alpha_fixture;`);
  const owner="owner_issuer=current_setting('explore.report_issuer',true) AND owner_subject=current_setting('explore.report_subject',true)";
  await db.exec(`create policy alpha_study_read on explore_study_private.owned_studies for select to alpha_fixture using (${owner});
    create policy alpha_report_scope on explore_study_private.alpha_frequency_reports to alpha_fixture using (${owner}) with check (${owner});
    create policy alpha_study_insert on explore_study_private.owned_studies for insert to alpha_fixture with check (
      ${owner} AND (${freshStudyFixtures.map((fixture,i)=>`(owner_subject='alpha-${i?"b":"a"}' AND id='${fixture.id}' AND file_name='${fixture.fileName}' AND
        title='${fixture.fileName.slice(0,-4)}' AND file_bytes=decode('${Buffer.from(fixture.csv).toString("hex")}','hex'))`).join(" OR ")}));`);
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
    const url=new nativeURL(req.url);
    if(url.pathname==="/.netlify/functions/alpha-frequency-report"){
      const body=req.method==="POST"?await req.clone().json():null;
      if(body)uploads.push(body.id);
      const result=await api(req);
      if(result.status===201){createCount++;if(lost){lost=false;throw Error("Lost acknowledgement after durable save.");}}
      return result;
    }
    if(url.pathname==="/.netlify/functions/owned-studies")return studies(req);
    return new Response(null,{status:404});
  }));
  const node=document.createElement("div");document.body.append(node);
  let root=createRoot(node);
  const find=(text:string)=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent?.trim()===text);
  const until=async (fn:()=>boolean)=>vi.waitFor(async()=>{await act(async()=>{await new Promise(r=>setTimeout(r,10));});expect(fn(),document.body.textContent??"").toBe(true);},{timeout:6500});
  const click=async (text:string)=>{await until(()=>!!find(text)&&!find(text)!.disabled);await act(async()=>find(text)!.click());};
  const mount=async (name:string)=>{await act(async()=>root.render(<ServerStudyLibrary refresh={0}/>));await click("Open "+name);await until(()=>!!node.querySelector('[aria-label="Study frequency analysis"]'));};
  const swap=async (account:string,rev:string,name:string)=>{
    await act(async()=>root.unmount());auth.account=account;auth.revision=rev;
    root=createRoot(node);await mount(name);
  };
  try{
    const fixtureRequest=(body:string)=>new Request("http://127.0.0.1:5173/.netlify/functions/owned-studies",
      {method:"POST",body,headers:{"Authorization":"Bearer alpha-a","Content-Type":"application/json","Idempotency-Key":randomUUID()}});
    expect((await closedStudies(fixtureRequest("{}"))).status).toBe(405);
    expect((await studies(fixtureRequest(JSON.stringify({fileName:freshStudyFixtures[1].fileName})))).status).toBe(400);
    expect((await studies(fixtureRequest(" ".repeat(8193)))).status).toBe(413);
    const importFresh=async(i:number)=>{
      let saved:string|undefined;
      const fixture=freshStudyFixtures[i];
      await act(async()=>root.render(<LocalCsvImportDialog serverMode onClose={()=>{}}
        onAdd={async(dataset,source,key)=>{
          if(!source||!key)throw Error("Original CSV and save key are required.");
          saved=await saveServerStudy(dataset,source,key);
          expect(await saveServerStudy(dataset,source,key)).toBe(saved);
          return true;
        }}/>));
      const input=document.querySelector("input[type=file]")!;
      await act(async()=>{
        Object.defineProperty(input,"files",{value:[new File([fixture.csv],fixture.fileName)]});
        input.dispatchEvent(new Event("change",{bubbles:true}));
      });
      await click("Save study");
      await until(()=>saved===fixture.id);
    };
    await importFresh(0);
    await mount(studyA);
    expect(find("Save frequency report")).toBeUndefined();
    auth.reportDev=true;await swap("alpha-a","2",studyA);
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
    await act(async()=>root.unmount());auth.account="alpha-b";auth.revision="3";root=createRoot(node);
    await act(async()=>root.render(<ServerStudyLibrary refresh={0}/>));
    await until(()=>node.textContent!.includes("No saved studies"));
    expect(find("Open "+studyA)).toBeUndefined();
    await importFresh(1);
    await mount(studyB);
    expect(node.textContent).toContain("Only B");
    expect(node.textContent).not.toContain("Café, Inc");
    await click("Load saved frequency reports");
    await until(()=>node.textContent!.includes("No saved reports for this study."));
    expect(find("Reopen report 1 (column 1)")).toBeUndefined();
    const chooseB=node.querySelector<HTMLSelectElement>('[aria-label="Study frequency analysis"] select')!;
    await act(async()=>{chooseB.value="0";chooseB.dispatchEvent(new Event("change",{bubbles:true}));});
    await click("Save frequency report");
    await until(()=>node.textContent!.includes("Report saved."));
    await swap("alpha-b","4",studyB);
    await click("Load saved frequency reports");
    await click("Reopen report 1 (column 1)");
    await until(()=>node.textContent!.includes("Saved report reopened."));
    expect(node.querySelector("table[aria-label$='frequency table'] tbody")?.textContent).toBe("Only B1100.0%Blank responses0Not included");
    await click("Download frequency CSV");
    expect(await exports[0].text()).toContain('"Only B",1,1,0,100.0');
    await swap("alpha-a","5",studyA);
    expect(find("Open "+studyB)).toBeUndefined();
    expect(node.querySelector("table[aria-label$='frequency table']")).toBeNull();
    await click("Load saved frequency reports");
    await click("Reopen report 1 (column 1)");
    await until(()=>node.textContent!.includes("Saved report reopened."));
    const table=node.querySelector("table[aria-label$='frequency table']")!;
    expect(Array.from(table.querySelectorAll("tbody tr"),r=>r.textContent)).toEqual(["Alpha266.7%","Café, Inc133.3%","Blank responses1Not included"]);
    expect(Array.from(node.querySelectorAll(".frequency-chart-label"),el=>el.textContent)).toEqual(["Alpha","Café, Inc"]);
    await click("Download frequency CSV");
    expect(clickAnchor).toHaveBeenCalledTimes(2);
    expect(createCount).toBe(2);
    expect(await exports[1].text()).toContain('"Café, Inc",1,3,1,33.3');
  }finally{
    await act(async()=>root.unmount());node.remove();clickAnchor.mockRestore();vi.unstubAllGlobals();vi.unstubAllEnvs();
    await db.close();await rm(dir,{recursive:true,force:true});auth.reportDev=false;
  }
},35_000);
