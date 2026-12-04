import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createLocalJWKSet, exportJWK, generateKeyPair, SignJWT} from "jose";
import {expect,it} from "vitest";
import {frequencyPreviewHandler,verifiedSupabaseReportIdentity} from "../../../netlify/functions/alpha-frequency-report";
import {frequencyReportPath,privateFrequencyReportApi} from "../../../shared/server/frequencyReportApi";
import {importDatasetBuffer} from "../../../src/features/data/datasetImportModel";
import {studyFrequencyCsv} from "../../../src/features/serverStudyLibrary/studyFrequency";

const context={site:{name:"ecofocus-explore"},deploy:{context:"deploy-preview",published:false},user:{id:"synthetic-netlify-member"}};
const url="https://deploy-preview-25--ecofocus-explore.netlify.app"+frequencyReportPath;
const issuer="https://synthetic.example.invalid/auth/v1";
const accounts=["ee82ffe7-0c66-4888-bac1-aff24784dd62","85c55350-df03-4dd8-b544-8e2f416153e7"];
const studies=["27054440-5d45-4748-9a00-9c0d156a79b2","215c318f-6660-418f-ae20-378d160ab4ee"];
const ids=["14c47351-c9a7-4e1f-b68c-e6d2a57cf18f","9a8e49e1-ef82-4390-8efc-bb9e5382d5fe"];
const request=(token?:string,q="",body?:unknown)=>new Request(url+q,{method:body?"POST":"GET",
  headers:{...(token?{Authorization:"Bearer "+token}:{}),...(body?{"Content-Type":"application/json"}:{})},
  ...(body?{body:JSON.stringify(body)}:{})});

it("requires explicit enablement, an unpublished team-protected preview and an app session before configuration",async()=>{
  let enabled=false, visits=0;
  const api=frequencyPreviewHandler(()=>enabled,()=>{visits++;throw Error("not configured");});
  expect((await api(request("placeholder"),context)).status).toBe(404);
  enabled=true;
  for(const wrong of [
    {...context,site:{name:"different-site"}},
    {...context,deploy:{context:"production",published:false}},
    {...context,deploy:{context:"deploy-preview",published:true}},
    {...context,deploy:{context:"deploy-preview"}},
    {...context,user:undefined},
  ]) expect((await api(request("placeholder"),wrong)).status).toBe(404);
  expect((await api(request(),context)).status).toBe(401);
  expect(visits).toBe(0);
  expect((await api(request("placeholder"),context)).status).toBe(503);
  expect(visits).toBe(1);
});

const entry=process.env.EXPLORE_PGLITE_ENTRY;
it.skipIf(!entry)("private route saves and reopens after database restart using only the dedicated role",async()=>{
  if(!entry?.startsWith("/tmp/"))throw Error("Use a disposable local PGlite package.");
  const {PGlite}=await import(/* @vite-ignore */pathToFileURL(entry).href);
  const dir=await mkdtemp(join(tmpdir(),"report-adapter-"));
  let db=new PGlite(dir);
  const {publicKey,privateKey}=await generateKeyPair("ES256");
  const jwk=await exportJWK(publicKey);
  const getIdentity=verifiedSupabaseReportIdentity(issuer,createLocalJWKSet({keys:[{...jwk,kid:"synthetic-key",alg:"ES256"}]}));
  const signed=(sub:string,role="authenticated",aud="authenticated")=>new SignJWT({role})
    .setProtectedHeader({alg:"ES256",kid:"synthetic-key"}).setSubject(sub).setIssuer(issuer).setAudience(aud)
    .setIssuedAt().setExpirationTime("10m").sign(privateKey);
  const tokens=await Promise.all(accounts.map(account=>signed(account)));
  const api=frequencyPreviewHandler(()=>true,()=>privateFrequencyReportApi({enabled:true,getIdentity,pool:{connect:async()=>({
    query:(sql:string,values?:unknown[])=>db.query(sql,values),release(){},
  })}}));
  const source="Brand,Group\nAlpha,A\nAlpha,B\nBeta,A\n,B\n";
  const imported=await importDatasetBuffer(new TextEncoder().encode(source).buffer,"fixture.csv");
  if(!imported.dataset)throw Error("Bad fixture");
  const definitions=ids.map((id,index)=>({id,studyId:studies[index],fieldIndex:0,fieldId:imported.dataset!.fields[0].id}));
  try {
    await db.exec(`create schema explore_study_private;
      create table explore_study_private.owned_studies(id uuid primary key,owner_issuer text not null,owner_subject text not null,study jsonb not null,file_name text not null,file_bytes bytea not null);
      alter table explore_study_private.owned_studies enable row level security;`);
    await db.exec(await readFile(new URL("./private-report-schema.sql",import.meta.url),"utf8"));
    for(let i=0;i<2;i++)await db.query("insert into explore_study_private.owned_studies values ($1,$2,$3,$4,'fixture.csv',$5)",[studies[i],issuer,accounts[i],{dataset:imported.dataset},Buffer.from(source)]);
    await db.exec("set role explore_frequency_report_service");
    await expect(db.query("select file_bytes from explore_study_private.owned_studies")).rejects.toMatchObject({code:"42501"});
    expect((await db.query("select id from explore_study_private.frequency_report_sources")).rows).toEqual([]);
    expect((await api(request(await signed(accounts[0],"service_role"),"",definitions[0]),context)).status).toBe(401);
    expect((await api(request(await signed(accounts[0],"authenticated","wrong"),"",definitions[0]),context)).status).toBe(401);
    for(let i=0;i<2;i++) {
      expect((await api(request(tokens[i],"",definitions[i]),context)).status).toBe(201);
      expect((await api(request(tokens[i],"",definitions[i]),context)).status).toBe(200);
    }
    await db.close();
    db=new PGlite(dir);
    await db.exec("set role explore_frequency_report_service");
    for(let i=0;i<2;i++) {
      const result=await api(request(tokens[i],"?id="+ids[i]+"&view=1"),context);
      expect(result.status).toBe(200);
      const view=await result.json();
      expect(view).toMatchObject({report:definitions[i],summary:{total:4,answered:3,blank:1}});
      expect(Object.keys(view).sort()).toEqual(["fieldLabel","report","summary"]);
      expect(studyFrequencyCsv(view.summary,view.fieldLabel)).toContain('"Alpha",2,3,1,66.7');
      expect((await api(request(tokens[i],"?id="+ids[1-i]+"&view=1"),context)).status).toBe(404);
      expect(await (await api(request(tokens[i],"?study="+studies[1-i]),context)).json()).toEqual({reports:[]});
    }
  }finally{await db.close();await rm(dir,{recursive:true,force:true});}
},40_000);
