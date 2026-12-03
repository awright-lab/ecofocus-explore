// Package only into the unpublished team-protected preview. Never mount from main.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { X509Certificate } from "node:crypto";
import * as tls from "node:tls";
// @ts-expect-error The pinned pg driver has no installed declarations.
import pg from "pg";
import { alphaReportPreviewOrigin } from "../../../shared/alphaReportPreview";
import { localFrequencyReportApi } from "./frequency-report";

const exactProject = "__ALPHA_PUBLIC_PROJECT_REF__";
const managedHost = "aws-1-ca-central-1.pooler.supabase.com";
const approvedFingerprint = "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA";
type Context={site?:{name?:string};deploy?:{context?:string;published?:boolean};user?:{id?:string}};
type Owner={issuer:string;subject:string};
type Db={query(sql:string,params?:unknown[]):Promise<{rows:Record<string,unknown>[]}>;release(discard?:boolean):void};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const reply=(status:number,value:unknown)=>Response.json(value,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const unavailable=()=>reply(503,{error:"Private alpha test unavailable."});
const notFound=()=>reply(404,{error:"Not found."});
const role="explore_alpha_report_preview_service";
const sourceTable="explore_study_private.owned_studies";

export function isPrivateAlphaContext(request:Request,context:Context) {
  return context.site?.name==="ecofocus-explore" && context.deploy?.context==="deploy-preview" &&
    context.deploy.published===false && typeof context.user?.id==="string" && !!context.user.id &&
    new URL(request.url).origin===alphaReportPreviewOrigin;
}
function configure() {
  if(!/^[a-z]{20}$/.test(exactProject))throw Error("Missing project ref.");
  const raw=process.env.ALPHA_REPORT_QA_SETTINGS;
  if(!raw||raw.length>4096)throw Error("Private alpha test disabled.");
  const value=JSON.parse(raw);
  if(!value||value.enabled!==true||!Array.isArray(value.subjects)||value.subjects.length!==2||
    new Set(value.subjects).size!==2||!value.subjects.every((s:unknown)=>typeof s==="string"&&uuid.test(s))||
    typeof value.ca!=="string"||value.ca.length>4096||
    new X509Certificate(value.ca).fingerprint256!==approvedFingerprint)throw Error("Invalid private alpha setting.");
  const connection=new URL(value.url);
  if(connection.protocol!=="postgresql:"||connection.hostname!==managedHost||connection.port!=="6543"||
    connection.pathname!=="/postgres"||connection.username!==role+"."+exactProject||!connection.password||
    connection.hash||connection.search!=="?sslmode=verify-full")throw Error("Invalid private alpha database scope.");
  connection.search="";
  const issuer="https://"+exactProject+".supabase.co/auth/v1";
  const keys=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks.json"),{timeoutDuration:5000});
  const roots=tls.getCACertificates?tls.getCACertificates("default"):tls.rootCertificates;
  const pool=new pg.Pool({connectionString:connection.href,max:2,connectionTimeoutMillis:5000,ssl:{rejectUnauthorized:true,ca:[...roots,value.ca]}});
  const getIdentity=async (token:string):Promise<Owner|null>=>{
    try {
      const {payload}=await jwtVerify(token,keys,{issuer,audience:"authenticated",algorithms:["ES256","RS256"],requiredClaims:["sub","iat","exp"]});
      return payload.is_anonymous!==true && payload.sub && value.subjects.includes(payload.sub) ? {issuer,subject:payload.sub} : null;
    } catch{return null;}
  };
  const api=localFrequencyReportApi({pool,getIdentity,enabled:true,hosted:true});
  const getStudy=async (request:Request)=>{
    if(request.method!=="GET")return reply(405,{error:"This rehearsal opens existing test studies only."});
    const auth=request.headers.get("Authorization");
    const owner=auth?.startsWith("Bearer ")&&auth.length<=8199 ? await getIdentity(auth.slice(7)) : null;
    if(!owner)return reply(401,{error:"Sign in as a synthetic test account."});
    const q=new URL(request.url).searchParams;
    const id=q.get("id"), search=q.get("search")??"";
    const list=q.get("list")==="1";
    if(list ? id||[...q].some(([key])=>!["list","search","limit"].includes(key))||Buffer.byteLength(search)>128
      : !id||!uuid.test(id)||[...q].length!==1)return notFound();
    const db:Db=await pool.connect();
    let discard=false;
    try {
      await db.query("begin");
      await db.query("select set_config('explore.report_issuer',$1,true),set_config('explore.report_subject',$2,true)",[owner.issuer,owner.subject]);
      const args=[owner.issuer,owner.subject];
      const result=list
        ? await db.query(`select id,title from ${sourceTable} where owner_issuer=$1 and owner_subject=$2
            and strpos(lower(title),lower($3))>0 order by updated_at desc,id limit 20`,[...args,search])
        : await db.query(`select id,study from ${sourceTable} where owner_issuer=$1 and owner_subject=$2
            and id=$3::uuid and lower(file_name) like '%.csv' and octet_length(study::text)<=262144`,[...args,id]);
      await db.query("commit");
      return list?reply(200,{studies:result.rows,nextCursor:null}):result.rows[0]?reply(200,result.rows[0]):notFound();
    }catch(e){try{await db.query("rollback");}catch{discard=true;}return unavailable();}
    finally{db.release(discard);}
  };
  return {api,getStudy};
}
let configured:ReturnType<typeof configure>|undefined;
export default async function handler(request:Request,context:Context) {
  if(!isPrivateAlphaContext(request,context))return notFound();
  const path=new URL(request.url).pathname;
  if(!["/.netlify/functions/alpha-frequency-report","/.netlify/functions/owned-studies"].includes(path))return notFound();
  try {
    configured??=configure();
    return path.endsWith("/owned-studies") ? await configured.getStudy(request) : await configured.api(request);
  } catch {return unavailable();}
}
