import {createServer} from 'node:http';
import {createClient} from '@supabase/supabase-js';
import {SignJWT} from 'jose';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
// Disposable loopback Auth and Postgres only. Never point this at a hosted project.
const localSecret = process.env.LOCAL_SYNTHETIC_JWT_SECRET;
if (!localSecret || localSecret.length < 32) throw Error('A disposable local JWT secret is required.');
const secret = new TextEncoder().encode(localSecret);
const jwt = await new SignJWT({role:'service_role'}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('10m').sign(secret);
const anonJwt = await new SignJWT({role:'anon'}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('10m').sign(secret);
const proxy = createServer(async (req,res)=>{try{const chunks=[];for await(const c of req)chunks.push(c);const h={...req.headers};delete h.host;const r=await fetch('http://127.0.0.1:19999'+req.url.replace(/^\/auth\/v1/,''),{method:req.method,headers:h,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks)});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch{res.writeHead(500);res.end();}});
await new Promise(r=>proxy.listen(19998,'127.0.0.1',r));
try {
 const admin=createClient('http://127.0.0.1:19998',jwt,{auth:{persistSession:false,autoRefreshToken:false}});
 const localEmail=randomUUID()+'@example.invalid';
 const link=await admin.auth.admin.generateLink({type:'invite',email:localEmail});
 if(link.error || !link.data?.properties?.email_otp){console.log('GENERATE_FAILED',link.error?.status);process.exitCode=1;} else {
  const browser=createClient('http://127.0.0.1:19998',anonJwt,{auth:{persistSession:false,autoRefreshToken:false}});
  const invalid=await browser.auth.verifyOtp({email:localEmail,token:'wrong-code',type:'invite'});
  if (!invalid.error) throw Error('invalid accepted');
  const result=await browser.auth.verifyOtp({email:localEmail,token:link.data.properties.email_otp,type:'invite'});
  if(result.error || !result.data.session) throw Error('verify failed');
  const reused=await browser.auth.verifyOtp({email:localEmail,token:link.data.properties.email_otp,type:'invite'});
  if (!reused.error) throw Error('reused accepted');
  const password=randomUUID()+'X!a1';
  const saved=await browser.auth.updateUser({password});
  if(saved.error) throw Error('password failed');
  const signout=await browser.auth.signOut();
  if(signout.error) throw Error('signout failed');
  const login=await browser.auth.signInWithPassword({email:localEmail,password});
  if(login.error || !login.data.session) throw Error('login failed');
  const expiredEmail=randomUUID()+'@example.invalid';
  const expiredLink=await admin.auth.admin.generateLink({type:'invite',email:expiredEmail});
  if(expiredLink.error) throw Error('expired setup failed');
  const db=new pg.Client({host:'127.0.0.1',port:25433,user:'postgres',database:'alpha_invite_local'});
  await db.connect();
  try { await db.query("update auth.users set confirmation_sent_at = now() - interval '2 days' where email = $1",[expiredEmail]); } finally { await db.end(); }
  const expired=await browser.auth.verifyOtp({email:expiredEmail,token:expiredLink.data.properties.email_otp,type:'invite'});
  if(!expired.error) throw Error('expired accepted');
  console.log('INVITE_ACCEPT_INVALID_REUSED_EXPIRED_PASSWORD_SIGNOUT_LOGIN_PASSED');
 }
} catch {console.log('LOCAL_AUTH_UNEXPECTED_FAILURE');process.exitCode=1;} finally {proxy.close();}
