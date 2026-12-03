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
 const {handler}=await import('../owned-studies');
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
