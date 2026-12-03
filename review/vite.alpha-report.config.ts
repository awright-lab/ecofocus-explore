import { defineConfig, mergeConfig, type Plugin } from "vite";
import { createRemoteJWKSet, jwtVerify } from "jose";
// @ts-expect-error The pinned pg driver has no installed declarations.
import pg from "pg";
import base from "./vite.config";
import { localFrequencyReportApi } from "./docs/validation/alpha-study-report/frequency-report";

const endpoint="/.netlify/functions/alpha-frequency-report";
const numericLoopback=(url:URL)=>["127.0.0.1","[::1]"].includes(url.hostname);

function localReportRoute():Plugin {
  return {
    name:"synthetic-alpha-report-route",
    apply:"serve",
    configureServer(server) {
      if(process.env.VITE_ALPHA_FREQUENCY_REPORTS!=="1")return;
      const database=new URL(process.env.ALPHA_REPORT_LOCAL_DATABASE_URL??"");
      const issuer=new URL(process.env.STUDY_AUTH_ISSUER??"");
      const jwks=new URL(process.env.STUDY_AUTH_JWKS_URL??"");
      const audience=process.env.STUDY_AUTH_AUDIENCE;
      if(![database,issuer,jwks].every(numericLoopback) || !/^postgres(?:ql)?:$/.test(database.protocol) ||
         database.username!=="alpha_fixture" || issuer.protocol!=="http:" || jwks.protocol!=="http:" ||
         issuer.href!==process.env.STUDY_AUTH_ISSUER || jwks.username || jwks.password || jwks.hash || !audience)
        throw Error("Alpha reports require a restricted local fixture database and local test issuer.");
      const keys=createRemoteJWKSet(jwks,{timeoutDuration:3500});
      const pool=new pg.Pool({connectionString:database.href,max:2,connectionTimeoutMillis:3000});
      server.httpServer?.once("close",()=>void pool.end().catch(()=>{}));
      const handle=localFrequencyReportApi({enabled:true,pool,getIdentity:async token=>{
        try{
          const {payload}=await jwtVerify(token,keys,{issuer:issuer.href,audience,algorithms:["RS256"],requiredClaims:["sub","iat","exp"]});
          return typeof payload.sub==="string" && payload.sub.length<=255 ? {issuer:issuer.href,subject:payload.sub} : null;
        }catch{return null;}
      }});
      server.middlewares.use(async (req,res,next)=>{
        const raw=req.url??"";
        if(raw!==endpoint&&!raw.startsWith(endpoint+"?"))return next();
        if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"")) {res.writeHead(404).end();return;}
        try{
          const headers=new Headers();
          for(const name of ["authorization","content-type"]) {
            const value=req.headers[name]; if(typeof value==="string")headers.set(name,value);
          }
          const body:Buffer[]=[];
          let length=0;
          for await (const part of req) {
            const bytes=Buffer.from(part);length+=bytes.length;
            if(length>2048) {res.writeHead(413).end();return;}
            body.push(bytes);
          }
          const response=await handle(new Request("http://127.0.0.1"+raw,{method:req.method,headers,
            ...(length && req.method==="POST"?{body:new Uint8Array(Buffer.concat(body))}:{})}));
          res.writeHead(response.status,Object.fromEntries(response.headers));
          res.end(await response.text());
        } catch {res.writeHead(503,{"Cache-Control":"no-store"}).end();}
      });
    },
  };
}
export default defineConfig(()=>{
  const raw=process.env.ALPHA_REPORT_LOCAL_STUDY_ORIGIN;
  const source=raw ? new URL(raw) : undefined;
  if(source && (!numericLoopback(source) || source.protocol!=="http:" || source.origin!==raw || source.username || source.password))
    throw Error("The synthetic Study Library origin must be an HTTP loopback origin.");
  return mergeConfig(base,{server:{host:"127.0.0.1",...(source ? {
    proxy:{"/.netlify/functions/owned-studies":{target:source.origin}},
  } : {})},plugins:[localReportRoute()]});
});
