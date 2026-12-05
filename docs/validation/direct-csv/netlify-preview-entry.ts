// Package this entry ONLY in the unpublished private Deploy Preview; never copy
// it to the main site's configured functions directory.
// @ts-expect-error The pinned pg driver has no installed declarations (same as owned-studies).
import pg from 'pg';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {X509Certificate} from 'node:crypto';
import * as tls from 'node:tls';
import {directCsvPreviewApi} from './server/direct-csv-preview-api';
type Context={site?:{name?:string};deploy?:{context?:string;published?:boolean};user?:{id?:string}};
type Api=ReturnType<typeof directCsvPreviewApi>;
let api:Api|undefined;
const json=(status:number,error:string)=>Response.json({error},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function configure() {
  const ref=process.env.DIRECT_CSV_PREVIEW_PROJECT_REF??'';
  const certificate=(process.env.DIRECT_CSV_PREVIEW_DB_CA??'').trim().replace(/\\n/g,'\n');
  const expectedHost=process.env.DIRECT_CSV_PREVIEW_POOLER_HOST??'';
  if(!/^[a-z]{20}$/.test(ref)||!/^aws-[01]-[a-z]+-[a-z]+-[1-9]\.pooler\.supabase\.com$/.test(expectedHost))throw Error('Invalid preview scope.');
  const u=new URL(process.env.DIRECT_CSV_PREVIEW_DATABASE_URL??'');
  if(u.protocol!=='postgresql:'||u.hostname!==expectedHost||u.port!=='6543'||u.pathname!=='/postgres'||u.username!=='explore_direct_csv_preview_service.'+ref||!u.password||u.hash||u.search!=='?sslmode=verify-full')throw Error('Invalid preview connection.');
  // pg promotes URL TLS fields over explicit options. Require verify-full above
  // and remove only that field so the explicit verified TLS CA stays in effect.
  u.search='';
  const ca=new X509Certificate(certificate);
  if(certificate.length>5120 || !ca.ca || ca.fingerprint256!==process.env.DIRECT_CSV_PREVIEW_CA_SHA256)throw Error('Unexpected database certificate.');
  const origin='https://'+ref+'.supabase.co';
  const keys=createRemoteJWKSet(new URL(origin+'/auth/v1/.well-known/jwks.json'),{timeoutDuration:5000});
  const roots=tls.getCACertificates?tls.getCACertificates('default'):tls.rootCertificates;
  const pool=new pg.Pool({connectionString:u.href,max:2,connectionTimeoutMillis:5000,ssl:{rejectUnauthorized:true,ca:[...roots,certificate]}});
  return directCsvPreviewApi({siteName:'ecofocus-explore',enabled:true,projectOrigin:origin,
    subjects:(process.env.DIRECT_CSV_PREVIEW_SUBJECTS??'').split(','),pool,
    getIdentity:async token=>{
      const {payload}=await jwtVerify(token,keys,{issuer:origin+'/auth/v1',audience:'authenticated',algorithms:['ES256','RS256'],requiredClaims:['sub','iat','exp']});
      return payload.sub&&payload.role==='authenticated'&&payload.is_anonymous!==true?{issuer:origin+'/auth/v1',subject:payload.sub}:null;
    },
  });
}
export default function handler(request:Request,context:Context) {
  if(context.site?.name!=='ecofocus-explore'||context.deploy?.context!=='deploy-preview'||context.deploy.published!==false||!context.user?.id)return json(404,'Not found.');
  if(process.env.DIRECT_CSV_PREVIEW_ENABLED!=='1')return json(503,'Direct CSV test is off.');
  try{api??=configure();return api(request,context);}
  catch{return json(503,'Direct CSV test is not configured.');}
}
