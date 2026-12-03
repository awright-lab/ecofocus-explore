import pg from 'pg';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import * as tls from 'node:tls';
import {directCsvPreviewApi} from './netlify/functions/direct-csv-preview-api';
const ref='__EXPLORE_DIRECT_PROJECT__';
const project='https://'+ref+'.supabase.co';
const keys=createRemoteJWKSet(new URL(project+'/auth/v1/.well-known/jwks.json'),{timeoutDuration:5000});
let api:ReturnType<typeof directCsvPreviewApi>|undefined;
export default async function preview(request:Request,context:any) {
  if(!context?.user?.id||context.site?.name!=='ecofocus-explore'||context.deploy?.context!=='deploy-preview'||context.deploy?.published!==false)return new Response(null,{status:404});
  if(process.env.DIRECT_CSV_PREVIEW_ENABLED!=='1')return Response.json({error:'Direct CSV test is off.'},{status:503});
  try{
    if(!api) {
      const u=new URL(process.env.DIRECT_CSV_PREVIEW_DATABASE_URL||'');
      if(u.protocol!=='postgresql:'||u.hostname!=='aws-1-ca-central-1.pooler.supabase.com'||u.port!=='6543'||u.pathname!=='/postgres'||u.username!=='explore_direct_csv_preview_service.'+ref||!u.password||u.hash||u.search!=='?sslmode=verify-full')throw Error('Invalid test connection.');
      u.search='';
      const ca=__EXPLORE_DIRECT_ROOT_CA__;
      const roots=tls.getCACertificates?tls.getCACertificates('default'):tls.rootCertificates;
      const pool=new pg.Pool({connectionString:u.href,max:2,connectionTimeoutMillis:5000,ssl:{rejectUnauthorized:true,ca:[...roots,ca]}});
      api=directCsvPreviewApi({siteName:'ecofocus-explore',enabled:true,projectOrigin:project,subjects:(process.env.DIRECT_CSV_PREVIEW_SUBJECTS||'').split(','),pool,
        getIdentity:async token=>{
          const {payload}=await jwtVerify(token,keys,{issuer:project+'/auth/v1',audience:'authenticated',algorithms:['ES256','RS256'],requiredClaims:['sub','iat','exp']});
          if(!payload.sub||payload.is_anonymous===true)return null;
          return {issuer:project+'/auth/v1',subject:payload.sub};
        }});
    }
    return await api(request,context);
  }catch{return Response.json({error:'Direct CSV test is not configured.'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
