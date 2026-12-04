import type {Context} from "@netlify/functions";
import {createRemoteJWKSet,jwtVerify,type JWTVerifyGetKey} from "jose";
import { privatePreviewPoolConfig, validPreviewSubject } from "../../shared/server/privatePreviewDatabase";
import {studyIssuer} from "../../shared/studyAuthConfig";
import {frequencyReportPath,privateFrequencyReportApi} from "../../shared/server/frequencyReportApi";
// @ts-expect-error The existing pg dependency has no installed declarations.
import pg from "pg";

type AccessContext={site?:{name?:string};deploy?:{context?:string;published?:boolean};user?:{id?:string}};
type Service=ReturnType<typeof privateFrequencyReportApi>;
const reply=(status:number,error:string)=>Response.json({error},{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const site="ecofocus-explore";

export function frequencyPreviewHandler(enabled:()=>boolean, getService:()=>Service) {
  return async (request:Request,context:AccessContext):Promise<Response>=>{
    // Context is set by Netlify, not supplied by caller headers.
    if(!enabled() || context.site?.name!==site || context.deploy?.context!=="deploy-preview" ||
        context.deploy.published!==false || !context.user?.id) return reply(404,"Not found.");
    const url=new URL(request.url);
    if(url.protocol!=="https:" || url.pathname!==frequencyReportPath) return reply(404,"Not found.");
    const auth=request.headers.get("authorization");
    if(!auth?.startsWith("Bearer ") || auth.length<8 || auth.length>8199) return reply(401,"Sign in required.");
    try{return await getService()(request);}
    catch{return reply(503,"Report service unavailable.");}
  };
}

function configure():Service {
  const issuer=studyIssuer(process.env.EXPLORE_PR25_AUTH_ISSUER);
  if(process.env.EXPLORE_PR25_AUTH_PROVIDER!=="insightcanvas-supabase")
    throw Error("Unexpected preview authentication provider.");
  const config=privatePreviewPoolConfig(process.env.EXPLORE_PR25_REPORT_DATABASE_URL??"",issuer,
    process.env.EXPLORE_PR25_POOLER_HOST??"", "explore_frequency_report_service",
    process.env.EXPLORE_PR25_POOLER_CA??"");
  const jwks=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks.json"),{timeoutDuration:5000});
  const verify=verifiedSupabaseReportIdentity(issuer,jwks);
  const pool=new pg.Pool(config);
  return privateFrequencyReportApi({pool,enabled:true,getIdentity:async token=>{
    const owner=await verify(token);
    return owner && validPreviewSubject(process.env.EXPLORE_PR25_TEST_SUBJECTS,owner.subject) ? owner : null;
  }});
}

export function verifiedSupabaseReportIdentity(issuer:string, keys:JWTVerifyGetKey) {
  return async (token:string)=>{
    try{
      const {payload}=await jwtVerify(token,keys,{issuer,audience:"authenticated",algorithms:["ES256","RS256"],requiredClaims:["sub","exp","iat"]});
      if(payload.role!=="authenticated" || payload.is_anonymous===true || typeof payload.sub!=="string" ||
         !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.sub)) return null;
      return {issuer,subject:payload.sub};
    }catch{return null;}
  };
}

let instance:Service|undefined;
const handler=frequencyPreviewHandler(()=>process.env.EXPLORE_FREQUENCY_REPORT_PREVIEW==="1",()=>instance??=configure());
export default (request:Request,context:Context)=>handler(request,context);
