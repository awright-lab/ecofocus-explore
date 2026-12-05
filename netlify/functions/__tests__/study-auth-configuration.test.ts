import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';

vi.mock('pg', () => ({ default: { Pool: class { async query() { return { rows: [] }; } } } }));
const issuer='https://synthetic.example.invalid/auth/v1';
let privateKey:CryptoKey, publicJwk:JWK;
beforeAll(async()=>{const pair=await generateKeyPair('RS256',{extractable:true});privateKey=pair.privateKey as CryptoKey;publicJwk={...await exportJWK(pair.publicKey),kid:'synthetic-key',alg:'RS256',use:'sig'};});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.resetModules();});
async function token(options:{iss?:string;aud?:string;anonymous?:boolean;expired?:boolean;noSubject?:boolean;noIssuedAt?:boolean;noExpiration?:boolean}={}) {
 const signed = new SignJWT({is_anonymous:options.anonymous??false}).setProtectedHeader({alg:'RS256',kid:'synthetic-key'}).setIssuer(options.iss??issuer).setAudience(options.aud??'authenticated');
 if(!options.noExpiration) signed.setExpirationTime(options.expired?'1 second ago':'5 minutes');
 if(!options.noSubject) signed.setSubject('synthetic-subject'); if(!options.noIssuedAt) signed.setIssuedAt();
 return signed.sign(privateKey);
}
async function invoke(auth?:string) {
 vi.stubEnv('EXPLORE_REHEARSAL_LOCAL','1');
 const {localOwnedStudiesHandler:handler}=await import('../../study/owned-studies-core');
 return handler({httpMethod:'GET',headers:auth?{authorization:`Bearer ${auth}`}:{},queryStringParameters:{},isBase64Encoded:false} as never,{} as never,()=>{});
}
it('fails closed when explicit issuer configuration is missing or invalid',async()=>{
 vi.stubEnv('STUDY_AUTH_PROVIDER','insightcanvas-supabase');vi.stubEnv('STUDY_DATABASE_URL','postgresql://synthetic:synthetic@127.0.0.1/synthetic');
 for(const invalid of ['', 'http://synthetic.example.invalid/auth/v1','https://user:pass@synthetic.example.invalid/auth/v1','https://synthetic.example.invalid/auth/v1?x=1']) {
  vi.stubEnv('STUDY_AUTH_ISSUER',invalid);expect((await invoke(await token()))?.statusCode).toBe(503);
 }
});
it('requires the exact configured issuer, authenticated audience, current token and non-anonymous subject',async()=>{
 vi.stubEnv('STUDY_AUTH_PROVIDER','insightcanvas-supabase');vi.stubEnv('STUDY_AUTH_ISSUER',issuer);vi.stubEnv('STUDY_DATABASE_URL','postgresql://synthetic:synthetic@127.0.0.1/synthetic');
 const fetchSpy=vi.fn(async(input:RequestInfo | URL)=>{expect(String(input)).toBe(`${issuer}/.well-known/jwks.json`);return new Response(JSON.stringify({keys:[publicJwk]}),{status:200,headers:{'content-type':'application/json'}});});vi.stubGlobal('fetch',fetchSpy);
 expect((await invoke(await token()))?.statusCode).toBe(200);
 for(const candidate of [await token({iss:'https://other.example.invalid/auth/v1'}),await token({aud:'other'}),await token({expired:true}),await token({anonymous:true}),await token({noSubject:true}),await token({noIssuedAt:true}),await token({noExpiration:true})]) expect((await invoke(candidate))?.statusCode).toBe(401);
 expect((await invoke())?.statusCode).toBe(401);expect(fetchSpy).toHaveBeenCalled();
});

it('runs the hosted entry with signed test identities and only its dedicated pool', async()=>{
 const {rootCertificates}=await import('node:tls');
 const {default:hosted}=await import('../owned-studies');
 const project='abcdefghijklmnopqrst', host='aws-1-ca-central-1.pooler.supabase.com';
 const previewIssuer='https://'+project+'.supabase.co/auth/v1';
 const a='6212ec57-03de-4e86-9e42-55d1398ee8e9', b='aea43f70-3737-42a8-83a1-ba375e3c07f9';
 const c='a9fd04be-f22f-409f-a4b0-a65bb9e92308';
 const db='postgresql://explore_pr25_study_service.'+project+':synthetic@'+host+':6543/postgres?sslmode=verify-full';
 for(const [key,value] of Object.entries({
  EXPLORE_OWNED_STUDIES_ENABLED:'1', EXPLORE_PR25_AUTH_PROVIDER:'insightcanvas-supabase',
  EXPLORE_PR25_AUTH_ISSUER:previewIssuer, EXPLORE_PR25_STUDY_DATABASE_URL:db,
  EXPLORE_PR25_POOLER_HOST:host, EXPLORE_PR25_POOLER_CA:rootCertificates[0], EXPLORE_PR25_TEST_SUBJECTS:a+','+b,
 })) vi.stubEnv(key,value);
 const fetchSpy=vi.fn(async(input:RequestInfo | URL)=>{
  expect(String(input)).toBe(previewIssuer+'/.well-known/jwks.json');
  return Response.json({keys:[publicJwk]});
 });
 vi.stubGlobal('fetch',fetchSpy);
 const signed=(sub:string,role:string)=>new SignJWT({role}).setProtectedHeader({alg:'RS256',kid:'synthetic-key'})
   .setIssuer(previewIssuer).setAudience('authenticated').setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
 const call=async(sub:string,role='authenticated')=>hosted(new Request('https://deploy-preview-25--ecofocus-explore.netlify.app/.netlify/functions/owned-studies?list=1',
  {headers:{authorization:'Bearer '+await signed(sub,role)}}), {
    site:{name:'ecofocus-explore'},deploy:{context:'deploy-preview',published:false},user:{id:'fixture-team'},
  } as never);
 expect((await call(c)).status).toBe(401);
 expect((await call(a,'anon')).status).toBe(401);
 const response=await call(a);
 expect(response.status).toBe(200);
 expect(await response.json()).toEqual({studies:[],nextCursor:null});
 expect(fetchSpy).toHaveBeenCalledTimes(1);
});
