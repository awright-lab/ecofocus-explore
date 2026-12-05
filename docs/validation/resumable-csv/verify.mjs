import assert from 'node:assert/strict';
import { runCrossTabSmoke } from './cross-tab-smoke.mjs';
import { runCheckpointGSmoke } from './checkpoint-g-smoke.mjs';
import { runRestoreCopySmoke } from './copy-i-smoke.mjs';
import { runCheckpointJSmoke } from './checkpoint-j-smoke.mjs';
import { runCheckpointKSmoke } from './checkpoint-k-smoke.mjs';
import { runCheckpointLSmoke } from './checkpoint-l-smoke.mjs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';

// All services, browser traffic and generated data are local and disposable.
// Docker refuses to pull, uses the cached image, and binds Postgres to loopback.
const require = createRequire(join(process.cwd(), 'package.json'));
const { createServer: createViteServer, preview } = await import(pathToFileURL(require.resolve('vite')));
const { generateKeyPair, exportJWK } = await import('jose');
const { getDatabase } = await import('@netlify/database');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const chrome = process.env.CHROMIUM_EXECUTABLE;
assert.ok(chrome, 'Set CHROMIUM_EXECUTABLE to an installed local Chromium.');
const docker = (...args) => { try { return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (error) { const log=String(error.stderr||''); const reason=['SQLSTATE 42P07','SQLSTATE 42P01','SQLSTATE 42501','SQLSTATE 3F000','connection refused','migrations','signing','key','schema','permission','already exists','dirty','duplicate key','duplicate migration','duplicate column','duplicate relation','SQLSTATE 23505','SQLSTATE 42710','syntax error','no such file','database','failed','auth','constraint','unique','relation','column','role','user','version','exists','migrate','grant','transaction','permission denied','syntax','database is dirty','schema_migrations','schema_migration','migrations are dirty'].filter(term=>log.toLowerCase().includes(term.toLowerCase())); const lines=log.split('\n');let msg='';for(const line of lines){try{const item=JSON.parse(line); if(item.level==='fatal'||item.level==='error')msg=String(item.msg||item.error||'')}catch{}} const tail=msg.slice(-300).replace(/https?:\/\/[^ ]+/g,'[url]').replace(/postgres(?:ql)?:\/\/[^ ]+/g,'[url]').replace(/[A-Za-z0-9_\/-]{24,}/g,'[redacted]');throw new Error(`Docker ${args[0]} failed (${reason.join(', ') || 'unclassified'}): ${tail}`); } };
const instance = `ecofocus-pilot-${randomBytes(6).toString('hex')}`;
const authInstance = `${instance}-auth`;
let authStarted = false;
const issuer = 'https://synthetic.example.invalid/auth/v1', audience = 'authenticated';
const csv = 'case_id,synthetic_marker\n1,AmberPilot\n2,BluePilot\n';
let vite, server, standard, production, browser, appOrigin, started = false, summary;
const syntheticSaves = [];
const syntheticRecoveries = [];
let syntheticConflicts = 0, dropUncommitted = false, dropCommittedNext = false;
let dropChunk = false, dropFinalize = false, chunkPositions = [], resumedAt = null, finalizedIds = [], batchedRecoveryIds = [], uploadActions = [];
const pageObservations=[];
const summaryObservations=[];
const issues = [], blocked = [], staticJsOrigins = new Set();
const cache = await mkdtemp(join(tmpdir(), 'ecofocus-vite-rehearsal-'));
const artifact = process.env.EXPLORE_REHEARSAL_ARTIFACT;
const defaultArtifact = process.env.EXPLORE_DEFAULT_ARTIFACT;
const staticMode = Boolean(defaultArtifact);
assert.ok(staticMode && artifact, 'Save recovery checks require both local static packages.');
if (staticMode) {
  assert.ok(artifact && isAbsolute(artifact) && isAbsolute(defaultArtifact), 'Static mode requires absolute opted-in and default package paths');
}
async function serveStatic(req, res, packageRoot) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname.startsWith('/.netlify/')) return res.writeHead(404).end();
  const root = resolve(packageRoot, 'dist');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return res.writeHead(400).end(); }
  if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').includes('..')) return res.writeHead(400).end();
  let file = resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(root + sep)) return res.writeHead(400).end();
  if (pathname === '/') file = join(root, 'index.html');
  let content;
  try { content = await readFile(file); } catch {
    if (extname(pathname)) return res.writeHead(404).end();
    try { content = await readFile(join(root, 'index.html')); file = join(root, 'index.html'); }
    catch { return res.writeHead(404).end(); }
  }
  const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.woff':'font/woff', '.woff2':'font/woff2', '.json':'application/json', '.ico':'image/x-icon' };
  res.writeHead(200, {'Content-Type':mime[extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store'});
  res.end(req.method === 'HEAD' ? undefined : content);
}
try {
  assert.equal(process.env.DOCKER_HOST, 'unix:///var/run/docker.sock', 'Docker must use the local Unix socket');
  docker('image', 'inspect', 'postgres:17-alpine');
  docker('image', 'inspect', 'supabase/gotrue:v2.197.0');
  docker('run', '-d', '--rm', '--pull=never', '--name', instance, '-e', 'POSTGRES_USER=synthetic', '-e', 'POSTGRES_PASSWORD=synthetic', '-e', 'POSTGRES_DB=synthetic', '-p', '127.0.0.1::5432', 'postgres:17-alpine');
  started = true;
  let ready = false;
  for (let tries = 0; tries < 100; tries++) {
    try { docker('exec', instance, 'pg_isready', '-U', 'synthetic', '-d', 'synthetic'); ready = true; break; } catch { await delay(200); }
  }
  assert.ok(ready, 'Disposable database failed to start');
  // The image briefly accepts connections during initialization before restarting.
  await delay(1500);
  const address = docker('port', instance, '5432/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const dbPort = Number(address.split(':')[1]);
  process.env.NETLIFY_DB_URL = `postgresql://synthetic:synthetic@127.0.0.1:${dbPort}/synthetic`;
  process.env.NETLIFY_DB_DRIVER = 'server';
  process.env.STUDY_AUTH_ISSUER = issuer;
  process.env.STUDY_AUTH_PROVIDER = 'insightcanvas-supabase';
  process.env.STUDY_DATABASE_URL = `postgresql://explore_study_service:synthetic@127.0.0.1:${dbPort}/synthetic`;
  process.env.STUDY_AUTH_AUDIENCE = audience;
  delete process.env.VITE_OWNERSHIP_PILOT;
  process.env.VITE_STAGING_SESSION_ADAPTER = '0';
  process.env.VITE_SUPABASE_STUDY_LIBRARY = '1';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_synthetic_local_only';
  process.env.VITE_SERVER_STUDY_LIBRARY = '1';
  for (const key of Object.keys(process.env)) if (/^SUPABASE/.test(key)) delete process.env[key];
  const db = getDatabase();
  let databaseReady = false;
  for (let tries = 0; tries < 50; tries++) {
    try { await db.pool.query('select 1'); databaseReady = true; break; } catch { await delay(200); }
  }
  assert.ok(databaseReady, 'Disposable database did not accept a TCP connection');
  await db.pool.query('create schema auth; create role postgres nologin; alter role synthetic set search_path=auth,public');
  await db.pool.query("create role explore_study_service login password 'synthetic'");
  await db.pool.query(await readFile('docs/validation/ownership-sql/synthetic-owned-schema.sql', 'utf8'));
  await db.pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql', 'utf8'));
  await db.pool.query(await readFile('docs/validation/resumable-csv/copy-schema.sql', 'utf8'));
  await db.pool.query(await readFile('docs/validation/resumable-csv/revision-schema.sql', 'utf8'));
  process.env.EXPLORE_RESUMABLE_LOCAL='1';
  await db.pool.end();
  // The dedicated service pool must work even when another site feature uses
  // Netlify's global Neon serverless driver.
  process.env.NETLIFY_DB_DRIVER = 'serverless';
  const { privateKey } = await generateKeyPair('ES256', {extractable:true});
  const signingKey = { ...await exportJWK(privateKey), kid: 'synthetic-local', alg: 'ES256', use: 'sig', key_ops: ['sign','verify'] };
  const authPort = await new Promise(resolve => { const socket = createTcpServer(); socket.listen(0, '127.0.0.1', () => { const port=socket.address().port; socket.close(() => resolve(port)); }); });
  const authEnv = { GOTRUE_API_HOST:'127.0.0.1', GOTRUE_API_PORT:String(authPort), API_EXTERNAL_URL:issuer, GOTRUE_DB_DRIVER:'postgres', GOTRUE_DB_DATABASE_URL:`postgres://synthetic:synthetic@127.0.0.1:${dbPort}/synthetic`, GOTRUE_SITE_URL:'http://127.0.0.1', GOTRUE_DISABLE_SIGNUP:'false', GOTRUE_JWT_ISSUER:issuer, GOTRUE_JWT_ADMIN_ROLES:'service_role', GOTRUE_JWT_AUD:audience, GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated', GOTRUE_JWT_EXP:'3600', GOTRUE_JWT_SECRET:'synthetic-local-secret-at-least-32-bytes', GOTRUE_JWT_KEYS:JSON.stringify([signingKey]), GOTRUE_EXTERNAL_EMAIL_ENABLED:'true', GOTRUE_MAILER_AUTOCONFIRM:'true' };
  const envArgs=Object.entries(authEnv).flatMap(([key,value])=>['-e',`${key}=${value}`]);
  docker('run','--rm','--pull=never','--network=host',...envArgs,'supabase/gotrue:v2.197.0','auth','migrate');
  docker('run','-d','--rm','--pull=never','--network=host','--name',authInstance,...envArgs,'supabase/gotrue:v2.197.0'); authStarted=true;
  const localAuth=`http://127.0.0.1:${authPort}`;
  let authReady=false;
  for(let tries=0;tries<100;tries++){try{if((await fetch(`${localAuth}/health`)).ok){authReady=true;break}}catch{} await delay(200)}
  assert.ok(authReady, 'Disposable local Supabase Auth did not start');
  // Sign-up is enabled only inside this disposable loopback container.
  const tokens = {};
  for(const account of ['a','b']) {
    const response=await fetch(`${localAuth}/signup`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`${account}@example.invalid`,password:'synthetic'})});
    assert.equal(response.status,200,'Local synthetic account creation failed');
    const body=await response.json(); const payload=JSON.parse(Buffer.from(body.access_token.split('.')[1],'base64url').toString());
    tokens[account]=body.access_token;
    assert.equal(payload.iss,issuer); assert.equal(payload.aud,audience);
  }
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => { if (String(input) === issuer + '/.well-known/jwks.json') return originalFetch(`${localAuth}/.well-known/jwks.json`,init); const u = new URL(String(input)); if (!['127.0.0.1','localhost','[::1]'].includes(u.hostname)) throw new Error('External server request blocked'); return originalFetch(input,init); };
  if (!staticMode) vite = await createViteServer({ root: process.cwd(), cacheDir:join(cache,'opted-in'), configFile: join(process.cwd(), 'vite.config.ts'), server: { middlewareMode: true, host: '127.0.0.1' }, logLevel: 'error' });
  // When supplied, exercise the independently built rehearsal function.
  // Static mode serves the generated UI assets; otherwise the UI uses Vite.
  process.env.EXPLORE_REHEARSAL_LOCAL = '1';
  let handler;
  if (artifact) {
    assert.ok(isAbsolute(artifact), 'The rehearsal artifact path must be absolute');
    ({ handler } = require(join(artifact, 'functions/owned-studies.cjs')));
  } else {
    ({ localOwnedStudiesHandler: handler } = await vite.ssrLoadModule('/netlify/study/owned-studies-core.ts'));
  }
  assert.equal(typeof handler, 'function', 'The rehearsal function must export a handler');
  server = createHttpServer(async (req, res) => {
    try {
      if (req.socket.remoteAddress !== '127.0.0.1' && req.socket.remoteAddress !== '::ffff:127.0.0.1' && req.socket.remoteAddress !== '::1') { res.writeHead(403).end(); return; }
      const url = new URL(req.url, appOrigin);
      if (url.pathname === '/.netlify/functions/owned-studies') {
        const chunks=[]; let size=0; for await (const chunk of req) { size+=chunk.length; if(size>200*1024){res.writeHead(413).end();return;} chunks.push(chunk); }
        const event={httpMethod:req.method,headers:req.headers,queryStringParameters:Object.fromEntries(url.searchParams),body:Buffer.concat(chunks).toString(),isBase64Encoded:false};
        if (req.method === 'POST' && dropUncommitted) { dropUncommitted=false; res.writeHead(503, {'content-type':'application/json'}); res.end(JSON.stringify({error:'Synthetic request not delivered'})); return; }
        const uploadRequest = url.searchParams.get('resumable')==='1' ? JSON.parse(event.body) : null;
        if (uploadRequest) uploadActions.push(uploadRequest.action);
        const response=await handler(event,{},undefined);
        if(req.method==='GET' && url.searchParams.has('id') && response.statusCode===200) {
          const data=JSON.parse(response.body);
          if(data.kind==='paged') pageObservations.push({page:data.page,rows:data.rows.length,bytes:Buffer.byteLength(response.body),keys:Object.keys(data).sort()});
          if(url.searchParams.get('summary')==='1') summaryObservations.push({bytes:Buffer.byteLength(response.body),keys:Object.keys(data).sort(),column:data.column,total:data.total,populated:data.populated,blank:data.blank,frequencies:data.frequencies});
        }
        if (uploadRequest?.action==='recover' && response.statusCode===200) batchedRecoveryIds.push(JSON.parse(response.body).id);
        if (uploadRequest?.action==='status' && response.statusCode===200) resumedAt=JSON.parse(response.body).received;
        if (uploadRequest?.action==='finalize' && response.statusCode===200) {
          finalizedIds.push(JSON.parse(response.body).id);
          if (dropFinalize) { dropFinalize=false; res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({error:'Synthetic finalize acknowledgement lost'}));return; }
        }
        if (uploadRequest?.action==='chunk' && response.statusCode===200) {
          chunkPositions.push(uploadRequest.position);
          if (dropChunk && uploadRequest.position===16384) { dropChunk=false; res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({error:'Synthetic interrupted upload'}));return; }
        }
        if (req.method === 'GET' && url.searchParams.has('recovery') && response.statusCode === 200) syntheticRecoveries.push(JSON.parse(response.body).id);
        if (req.method === 'POST' && response.statusCode === 201) {
          syntheticSaves.push({ key:req.headers['idempotency-key'], id:JSON.parse(response.body).id });
          if (syntheticSaves.length === 1 || dropCommittedNext) { dropCommittedNext=false; res.writeHead(503, {'content-type':'application/json'});res.end(JSON.stringify({error:'Synthetic lost acknowledgement'}));return; }
        }
        if (req.method === 'POST' && response.statusCode === 409) syntheticConflicts++;
        res.writeHead(response.statusCode,response.headers);res.end(response.body);return;
      }
      if (staticMode) await serveStatic(req,res,artifact); else vite.middlewares(req,res);
    } catch (error) { issues.push(`server: ${error.message}`); if(!res.headersSent)res.writeHead(500);res.end(); }
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  appOrigin=`http://127.0.0.1:${server.address().port}`;
  process.env.STUDY_AUTH_JWKS_URL=`${appOrigin}/__ownership-pilot/jwks`;
  browser = await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});
  async function newClient(origin) {
    const context=await browser.newContext({viewport:{width:1280,height:900}});
    await context.route('**/*', async route => {
      const url=new URL(route.request().url());
      if ((staticMode && url.origin===origin && url.pathname.startsWith('/auth/v1/')) || (!staticMode && url.origin==='https://synthetic.example.invalid')) {
        const upstream = `${localAuth}${url.pathname.slice('/auth/v1'.length)}${url.search}`;
        const request=route.request();
        const headers={}; for(const name of ['content-type','authorization']) { const value=request.headers()[name]; if(value) headers[name]=value; }
        const response=await originalFetch(upstream,{method:request.method(),headers,...(request.postData() ? {body:request.postData()} : {})});
        return route.fulfill({status:response.status,contentType:response.headers.get('content-type')||'application/json',body:await response.text()});
      }
      if(url.origin===origin)return route.continue();
      blocked.push(url.origin);return route.abort();
    });
    const page=await context.newPage();page.setDefaultTimeout(30000);page.on('pageerror',e=>issues.push(`browser: ${e.message}`));
    if (staticMode) page.on('request', request => { const url=new URL(request.url()); if (url.origin===origin && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js')) staticJsOrigins.add(origin); });
    await page.goto(origin,{waitUntil:'domcontentloaded'});return {context,page};
  }
  const primary=await newClient(appOrigin), page=primary.page;
  const nav=page.getByRole('navigation',{name:'Account session'});
  async function signIn(target,account,initial=true) {
    const n=target.getByRole('navigation',{name:'Account session'});
    if(!initial) { await n.getByRole('button',{name:'Sign out'}).click(); }
    await n.getByText('Signed out',{exact:true}).waitFor();
    await n.getByLabel('Email').fill(`${account}@example.invalid`);
    await n.getByLabel('Password').fill('synthetic');
    await n.getByRole('button',{name:'Sign in',exact:true}).click();
    await n.getByText('Signed in',{exact:true}).waitFor();
    await target.getByRole('button',{name:'Import CSV',exact:true}).waitFor();
  }
  async function library(target) { await target.getByRole('button',{name:/Study library/}).click(); await target.getByRole('region',{name:'Saved study library'}).waitFor(); }
  async function importStudy(target,name,marker,{lostAck=false}={}) {
    await target.getByRole('button',{name:'Import CSV',exact:true}).click();
    const dialog=target.getByRole('dialog',{name:'Import CSV'});
    await dialog.getByLabel('CSV file').setInputFiles({name:`${name}.csv`,mimeType:'text/csv',buffer:Buffer.from(`case_id,marker\n1,${marker}\n2,${marker}Two\n`)});
    await dialog.getByRole('region',{name:'Parsed study'}).waitFor();
    await dialog.getByRole('button',{name:'Save study',exact:true}).click();
    if (lostAck) {
      await dialog.getByRole('alert').filter({hasText:'Save confirmation was not received'}).waitFor();
      await dialog.getByRole('button',{name:'Close local import'}).click();
      await dialog.getByRole('alert',{name:'Discard local import'}).getByRole('button',{name:'Discard import and close'}).click();
      return;
    }
    await dialog.getByText('The study was saved to your study library.',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'Close local import'}).click();
  }
  async function openStudy(target,name,marker) {
    const saved=target.getByRole('region',{name:'Saved study library'});
    await saved.getByRole('button',{name:`Open ${name}`,exact:true}).click();
    const opened=saved.getByRole('region',{name:'Opened study'});
    await opened.getByRole('heading',{name,exact:true}).waitFor();
    assert.match(await opened.innerText(),/2 rows/);
    assert.match(await opened.innerText(),new RegExp(marker));
    assert.match(await opened.innerText(),new RegExp(marker+'Two'));
  }
  async function noStudyInBrowserStorage(target) {
    const stores=await target.evaluate(()=>({local:Object.fromEntries(Object.entries(localStorage)),session:Object.fromEntries(Object.entries(sessionStorage))}));
    const stored=JSON.stringify(stores);
    assert.doesNotMatch(stored,/AlphaMarker|BetaMarker|GammaMarker|DeltaMarker|AlphaSynthetic|BetaSynthetic|GammaSynthetic|DeltaSynthetic/);
    assert.equal(Object.keys(stores.local).filter(key=>key.startsWith('ecofocus:staging-workspace:')).length,0);
    for(const marker of ['AlphaMarker','BetaMarker','GammaMarker','DeltaMarker']) assert.ok(!stored.includes(Buffer.from(`case_id,marker\n1,${marker}\n2,${marker}Two\n`).toString('base64')));
  }
  console.log('Starting save recovery checks');
  await nav.getByText('Signed out',{exact:true}).waitFor();
  await signIn(page,'a');
  await library(page);
  await page.getByRole('region',{name:'Saved study library'}).getByText('No saved studies for this account.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Opened study'}).count(),0);
  await importStudy(page,'AlphaSynthetic','AlphaMarker',{lostAck:true});
  assert.equal(syntheticSaves.length,1); const originalId=syntheticSaves[0].id;
  const recoveryStorage=await page.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.startsWith('ecofocus:pending-save:')));
  assert.equal(recoveryStorage.length,1); assert.match(recoveryStorage[0][0],/^ecofocus:pending-save:\d{13}:[0-9a-f-]+$/i); assert.equal(recoveryStorage[0][1],'');
  await noStudyInBrowserStorage(page);
  // Reopen and close the import dialog, then reload with no CSV or rows retained.
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  await page.getByRole('dialog',{name:'Import CSV'}).getByRole('button',{name:'Close local import'}).click();
  await page.reload({waitUntil:'domcontentloaded'}); await signIn(page,'a');
  // The other signed-in owner cannot recover A's handle, and can save its own study.
  await signIn(page,'b',false); await library(page);
  let saved=page.getByRole('region',{name:'Saved study library'});
  await saved.getByRole('button',{name:'Check recent saves'}).click();
  await saved.getByRole('status').filter({hasText:'The save was not recovered'}).waitFor();
  assert.equal(syntheticRecoveries.at(-1),null);
  assert.equal(await saved.getByRole('button',{name:'Open AlphaSynthetic'}).count(),0);
  await importStudy(page,'BetaSynthetic','BetaMarker'); await library(page); await openStudy(page,'BetaSynthetic','BetaMarker');
  await signIn(page,'a',false); await library(page); saved=page.getByRole('region',{name:'Saved study library'});
  assert.equal(await saved.getByRole('button',{name:'Open BetaSynthetic'}).count(),0);
  await saved.getByRole('button',{name:'Check recent saves'}).click();
  await saved.getByRole('status').filter({hasText:'Your saved study was recovered'}).waitFor();
  await saved.getByRole('region',{name:'Opened study'}).getByRole('heading',{name:'AlphaSynthetic',exact:true}).waitFor();
  assert.equal(await saved.getByRole('button',{name:'Open AlphaSynthetic',exact:true}).count(),1);
  assert.equal(syntheticRecoveries.at(-1),originalId); assert.equal(syntheticSaves.length,2);
  assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('ecofocus:pending-save:')).length),0);
  // A committed synthetic save outside the server recovery window must not be resolved by its handle.
  dropCommittedNext=true; await importStudy(page,'DeltaSynthetic','DeltaMarker',{lostAck:true});
  // The fixture uses a disposable loopback database, never an existing project.
  const localAdmin = new (require('pg').Pool)({connectionString:process.env.NETLIFY_DB_URL});
  await localAdmin.query(`update explore_study_private.owned_studies set created_at=now()-interval '16 minutes' where id=$1`,[syntheticSaves[2].id]);
  await localAdmin.end();
  await page.reload({waitUntil:'domcontentloaded'}); await signIn(page,'a');
  await library(page); saved=page.getByRole('region',{name:'Saved study library'});
  await saved.getByRole('button',{name:'Check recent saves'}).click();
  await saved.getByRole('status').filter({hasText:'The save was not recovered'}).waitFor();
  assert.equal(syntheticRecoveries.at(-1),null);
  assert.equal(await saved.getByRole('button',{name:'Open DeltaSynthetic',exact:true}).count(),1);
  // A request dropped before reaching the server cannot be reconstructed.
  dropUncommitted=true; await importStudy(page,'GammaSynthetic','GammaMarker',{lostAck:true});
  await page.reload({waitUntil:'domcontentloaded'}); await signIn(page,'a');
  await library(page); saved=page.getByRole('region',{name:'Saved study library'});
  await saved.getByRole('button',{name:'Check recent saves'}).click();
  await saved.getByRole('status').filter({hasText:'The save was not recovered'}).waitFor();
  assert.equal(await saved.getByRole('button',{name:'Open GammaSynthetic'}).count(),0); assert.equal(syntheticSaves.length,3);
  // The user may reselect the file; no second save is made implicitly.
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'GammaSynthetic.csv',mimeType:'text/csv',buffer:Buffer.from('case_id,marker\n1,GammaMarker\n2,GammaMarkerTwo\n')});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor();
  await dialog.getByRole('button',{name:'Close local import'}).click();
  await dialog.getByRole('alert',{name:'Discard local import'}).getByRole('button',{name:'Discard import and close'}).click();
  assert.equal(syntheticSaves.length,3); await noStudyInBrowserStorage(page);
  // Exercise the bounded import with quoted commas, escaped quotes, Unicode and an embedded newline.
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Import CSV'});
  const sample='id,answer,code\r\n1,"Café, \"hello\"",001\r\n2,"東京\nline",  002  \r\n'.replace('\"hello\"','""hello""');
  await dialog.getByLabel('CSV file').setInputFiles({name:'BoundedSynthetic.csv',mimeType:'text/csv',buffer:Buffer.from(sample)});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor();
  await dialog.getByRole('button',{name:'Save study',exact:true}).click();
  await dialog.getByText('The study was saved to your study library.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Close local import'}).click();
  const beforeInvalid=syntheticSaves.length;
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'InvalidSynthetic.csv',mimeType:'text/csv',buffer:Buffer.from('id,answer\n1,"unclosed')});
  await dialog.getByRole('alert').filter({hasText:'Invalid CSV'}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Save study'}).count(),0);
  assert.equal(syntheticSaves.length,beforeInvalid);
  await dialog.getByRole('button',{name:'Close local import'}).click();
  const fresh=await newClient(appOrigin); await signIn(fresh.page,'a'); await library(fresh.page);
  let freshLibrary=fresh.page.getByRole('region',{name:'Saved study library'});
  await freshLibrary.getByRole('button',{name:'Open BoundedSynthetic',exact:true}).click();
  let opened=freshLibrary.getByRole('region',{name:'Opened study'});
  await opened.getByRole('heading',{name:'BoundedSynthetic',exact:true}).waitFor();
  const cells=await opened.locator('tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.querySelectorAll('td'),cell=>cell.textContent)));
  assert.deepEqual(cells,[['1','Café, "hello"','001'],['2','東京\nline','002']]);
  await fresh.context.close();
  const other=await newClient(appOrigin); await signIn(other.page,'b'); await library(other.page);
  freshLibrary=other.page.getByRole('region',{name:'Saved study library'});
  await freshLibrary.getByRole('button',{name:'Open BetaSynthetic',exact:true}).waitFor();
  assert.equal(await freshLibrary.getByRole('button',{name:'Open BoundedSynthetic',exact:true}).count(),0);
  await openStudy(other.page,'BetaSynthetic','BetaMarker'); await other.context.close();
  // Larger-than-inline synthetic CSV, staged in 16 KiB chunks.
  const lines=['id,marker,value,category,long,status'];
  for(let i=1;i<=1607;i++) {
    const suffix=i<=100 || i%2===1 ? ', yes ' : i%4===0 ? '' : ', \u00a0 ';
    const category=i<=100 ? 'A & B' : i%2===1 ? `C${String(Math.floor((i-101)/2)%12).padStart(2,'0')}` : '';
    const longValue=i===1 ? 'L'.repeat(257) : 'short';
    lines.push(`${i},ResumableMarker${i},${'x'.repeat(48)},${category},${longValue}${suffix}`);
  }
  const large=Buffer.from(lines.join('\n')+'\n');
  assert.ok(large.length>64*1024 && large.length<512*1024);
  dropChunk=true; chunkPositions=[];
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'ResumeSynthetic.csv',mimeType:'text/csv',buffer:large});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor();
  const previewPanel=dialog.getByRole('region',{name:'Parsed study'});
  assert.match(await previewPanel.innerText(),/1,607 total rows/);
  assert.match(await previewPanel.innerText(),/Preview: 20 of 1,607 rows/);
  assert.match(await previewPanel.innerText(),/Saving uploads and validates the entire file/);
  const sampleRows=await previewPanel.getByRole('table',{name:'CSV preview'}).locator('tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.querySelectorAll('td'),cell=>cell.textContent)));
  assert.equal(sampleRows.length,20);assert.equal(sampleRows[0][1],'ResumableMarker1');assert.equal(sampleRows[19][1],'ResumableMarker20');
  console.log(JSON.stringify({previewRows:sampleRows.length,previewRowJsonBytes:Buffer.byteLength(JSON.stringify(sampleRows)),totalRows:1607}));
  assert.doesNotMatch(await previewPanel.innerText(),/ResumableMarker1607/);
  await dialog.getByRole('button',{name:'Save study',exact:true}).click();
  await dialog.getByRole('alert').filter({hasText:'Synthetic interrupted upload'}).waitFor();
  assert.deepEqual(chunkPositions,[0,16384]);
  const storedUpload=await page.evaluate(()=>sessionStorage.getItem('ecofocus:pending-batched-upload'));
  assert.match(storedUpload,/^\d{13}:[0-9a-f-]{36}:[0-9a-f]{32}:[0-9a-f]{64}$/i);
  const storedBrowser=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));
  assert.doesNotMatch(storedBrowser,/ResumableMarker|ResumeSynthetic|access_token|refresh_token|synthetic-local-secret/);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('sb-')).length),0);
  await dialog.getByRole('button',{name:'Close local import'}).click();
  await dialog.getByRole('alert',{name:'Discard local import'}).getByRole('button',{name:'Discard import and close'}).click();
  const actionsBeforeReload=uploadActions.length;
  await page.reload({waitUntil:'domcontentloaded'}); await signIn(page,'a');
  assert.equal(uploadActions.length,actionsBeforeReload);
  chunkPositions=[];
  // A different same-name and same-length file must not be appended.
  const different=Buffer.from(large); different[different.length-3]=0x5a;
  await page.getByRole('button',{name:'Import CSV',exact:true}).click(); dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'ResumeSynthetic.csv',mimeType:'text/csv',buffer:different});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor(); assert.equal(uploadActions.length,actionsBeforeReload); await dialog.getByRole('button',{name:'Save study',exact:true}).click();
  await dialog.getByRole('alert').filter({hasText:'does not match'}).waitFor(); assert.equal(chunkPositions.length,0);
  await dialog.getByRole('button',{name:'Close local import'}).click();
  await dialog.getByRole('alert',{name:'Discard local import'}).getByRole('button',{name:'Discard import and close'}).click();
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'ResumeSynthetic.csv',mimeType:'text/csv',buffer:large});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor();
  dropFinalize=true;
  await dialog.getByRole('button',{name:'Save study',exact:true}).click();
  await dialog.getByRole('alert').filter({hasText:'Synthetic finalize acknowledgement lost'}).waitFor();
  assert.equal(resumedAt,32768); assert.equal(chunkPositions[0],32768); const resumedFrom=resumedAt;
  const pendingBeforeReload=await page.evaluate(()=>sessionStorage.getItem('ecofocus:pending-batched-finalize:'));
  assert.match(pendingBeforeReload,/^\d{13}:[0-9a-f-]{36}:[0-9a-f]{32}:[0-9a-f]{64}$/i);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify({...sessionStorage})),/ResumeSynthetic|ResumableMarker|access_token|refresh_token/);
  await page.reload({waitUntil:'domcontentloaded'}); await signIn(page,'a'); await library(page);
  const recoveringLibrary=page.getByRole('region',{name:'Saved study library'});
  await recoveringLibrary.getByRole('button',{name:'Check pending batched save'}).waitFor();
  assert.equal(finalizedIds.length,1);
  const positionsBeforeRecovery=chunkPositions.length;
  await recoveringLibrary.getByRole('button',{name:'Check pending batched save'}).click();
  await recoveringLibrary.getByText('Your saved study was recovered. Open it from the library.').waitFor();
  await recoveringLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).waitFor();
  assert.equal(await recoveringLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('ecofocus:pending-batched-finalize:')),null);
  assert.deepEqual(batchedRecoveryIds,[finalizedIds[0]]);
  assert.equal(finalizedIds.length,1); assert.equal(chunkPositions.length,positionsBeforeRecovery);
  // Inspect committed batches and exercise an invalid late row directly: the
  // browser preview rejects that file before it reaches the server.
  const pg = require('pg');
  const inspect = new pg.Pool({connectionString:process.env.NETLIFY_DB_URL});
  const savedId=finalizedIds[0];
  const persisted=await inspect.query('select batch_number, rows from explore_study_private.resumable_study_batches where study_id=$1 order by batch_number',[savedId]);
  assert.ok(persisted.rows.length>1);
  assert.equal(persisted.rows.reduce((sum,batch)=>sum+batch.rows.length,0),1607);
  persisted.rows.forEach((batch,index)=>{assert.equal(batch.batch_number,index);assert.ok(batch.rows.length<=100);assert.ok(Buffer.byteLength(JSON.stringify(batch.rows))<=256*1024)});
  // Exercise compatibility with studies written before the width was stored.
  await inspect.query("update explore_study_private.resumable_studies set study=study-'width' where id=$1",[savedId]);
  const direct=async (account,body)=>handler({httpMethod:'POST',headers:{authorization:`Bearer ${tokens[account]}`},queryStringParameters:{resumable:'1'},body:JSON.stringify(body),isBase64Encoded:false},{},undefined);
  const otherRead=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.b}`},queryStringParameters:{id:savedId,page:'1'},isBase64Encoded:false},{},undefined);
  assert.equal(otherRead.statusCode,404);
  const otherSummary=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.b}`},queryStringParameters:{id:savedId,summary:'1',column:'3'},isBase64Encoded:false},{},undefined);
  assert.equal(otherSummary.statusCode,404);
  const legacyList=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{},isBase64Encoded:false},{},undefined);
  assert.equal(legacyList.statusCode,200);assert.ok(JSON.parse(legacyList.body).studies.some(item=>item.id===savedId));
  const invalidList=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{list:'1',limit:'101'},isBase64Encoded:false},{},undefined);
  assert.equal(invalidList.statusCode,400);
  const historyEvent=(account,studyId)=>({httpMethod:'GET',headers:{authorization:`Bearer ${tokens[account]}`},queryStringParameters:{history:'1',id:studyId},isBase64Encoded:false});
  const savedHistory=await handler(historyEvent('a',savedId),{},undefined);
  assert.equal(savedHistory.statusCode,200);assert.equal(JSON.parse(savedHistory.body).revisions.length,1);
  assert.equal((await handler(historyEvent('b',savedId),{},undefined)).statusCode,404);
  assert.equal((await handler(historyEvent('a',originalId),{},undefined)).statusCode,404);
  const copyEvent=(account,sourceId)=>({httpMethod:'POST',headers:{authorization:`Bearer ${tokens[account]}`},queryStringParameters:{copy:'1'},body:JSON.stringify({sourceId,operationKey:'c7e7e399-2788-40d7-87e6-cf0fd1684444',title:'Synthetic guard check'}),isBase64Encoded:false});
  assert.equal((await handler(copyEvent('b',savedId),{},undefined)).statusCode,404);
  assert.equal((await handler(copyEvent('a',originalId),{},undefined)).statusCode,404);
  const copyStatusEvent={httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{copyRecovery:'c7e7e399-2788-40d7-87e6-cf0fd1684444'},isBase64Encoded:false};
  assert.deepEqual(JSON.parse((await handler(copyStatusEvent,{},undefined)).body),{id:null});
  process.env.EXPLORE_RESUMABLE_LOCAL='0';
  assert.equal((await handler(copyEvent('a',savedId),{},undefined)).statusCode,404);
  assert.equal((await handler(copyStatusEvent,{},undefined)).statusCode,404);
  assert.equal((await handler(historyEvent('a',savedId),{},undefined)).statusCode,404);
  process.env.EXPLORE_RESUMABLE_LOCAL='1';
  const otherCrossTab=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.b}`},queryStringParameters:{id:savedId,crosstab:'1',row:'0',column:'3'},isBase64Encoded:false},{},undefined);
  assert.equal(otherCrossTab.statusCode,404);
  const legacyCrossTab=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{id:originalId,crosstab:'1',row:'0',column:'1'},isBase64Encoded:false},{},undefined);
  assert.equal(legacyCrossTab.statusCode,404);
  const badCrossTab=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{id:savedId,crosstab:'1',row:'0',column:'0'},isBase64Encoded:false},{},undefined);
  assert.equal(badCrossTab.statusCode,404);
  const invalidColumn=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{id:savedId,summary:'1',column:'6'},isBase64Encoded:false},{},undefined);
  assert.equal(invalidColumn.statusCode,400);
  const smallSummary=await handler({httpMethod:'GET',headers:{authorization:`Bearer ${tokens.a}`},queryStringParameters:{id:originalId,summary:'1',column:'0'},isBase64Encoded:false},{},undefined);
  assert.equal(smallSummary.statusCode,404);
  const invalid=Buffer.concat([large,Buffer.from('1601,"unterminated')]);
  const manifest=[];for(let offset=0;offset<invalid.length;offset+=16384) manifest.push(createHash('sha256').update(invalid.subarray(offset,offset+16384)).digest('hex'));
  const startedInvalid=await direct('a',{action:'start',name:'LateInvalidSynthetic.csv',size:invalid.length,manifest});
  assert.equal(startedInvalid.statusCode,200);const invalidId=JSON.parse(startedInvalid.body).id;
  for(let offset=0;offset<invalid.length;offset+=16384) assert.equal((await direct('a',{action:'chunk',id:invalidId,position:offset,data:invalid.subarray(offset,offset+16384).toString('base64')})).statusCode,200);
  assert.equal((await direct('b',{action:'finalize',id:invalidId})).statusCode,404);
  assert.equal((await direct('a',{action:'finalize',id:invalidId})).statusCode,400);
  const absent=await inspect.query("select id from explore_study_private.resumable_studies where file_name='LateInvalidSynthetic.csv'");
  assert.equal(absent.rowCount,0);
  const staged=await inspect.query('select study_id from explore_study_private.resumable_uploads where id=$1',[invalidId]);
  assert.equal(staged.rows[0].study_id,null);
  await inspect.end();
  const largeFresh=await newClient(appOrigin); await signIn(largeFresh.page,'a'); await library(largeFresh.page);
  const largeLibrary=largeFresh.page.getByRole('region',{name:'Saved study library'});
  await largeLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).waitFor();
  assert.equal(await largeLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).count(),1);
  await largeLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).click();
  const largeOpened=largeLibrary.getByRole('region',{name:'Opened study'});
  await largeOpened.getByRole('heading',{name:'ResumeSynthetic',exact:true}).waitFor();
  assert.match(await largeOpened.innerText(),/1607 rows/);
  const summaryPanel=largeOpened.getByRole('region',{name:'Column summary'});
  await summaryPanel.getByText('Choose a column to see counts for the entire study.').waitFor();
  const firstPageStatuses=await largeOpened.getByRole('table',{name:'Study rows'}).locator('tbody tr').evaluateAll(rows=>rows.map(row=>row.querySelectorAll('td')[3]?.textContent));
  assert.equal(firstPageStatuses.filter(value=>value==='A & B').length,100);
  await summaryPanel.getByLabel('Choose a column').selectOption('3');
  await summaryPanel.getByText('Total: 1,607 · Populated: 854 · Blank: 753',{exact:true}).waitFor();
  assert.equal(summaryObservations.length,1);
  assert.deepEqual(summaryObservations[0].keys,['blank','column','frequencies','id','populated','total']);
  assert.deepEqual([summaryObservations[0].total,summaryObservations[0].populated,summaryObservations[0].blank],[1607,854,753]);
  const expectedEntries=[{label:'A & B',count:100},...Array.from({length:9},(_,i)=>({label:`C${String(i).padStart(2,'0')}`,count:63}))];
  assert.deepEqual(summaryObservations[0].frequencies,{status:'available',entries:expectedEntries,other:187});
  const frequencies=summaryPanel.getByRole('table',{name:'Full-study frequencies'});
  const frequencyRows=await frequencies.locator('tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.querySelectorAll('td'),cell=>cell.textContent)));
  assert.deepEqual(frequencyRows[0],['A & B','100','11.7%']);assert.deepEqual(frequencyRows[1],['C00','63','7.4%']);
  assert.deepEqual(frequencyRows.at(-1),['Other (remaining values)','187','21.9%']);
  assert.match(await summaryPanel.innerText(),/denominator: 854/);
  const chart=summaryPanel.locator('[data-testid="frequency-chart"]');
  assert.equal(await chart.getAttribute('aria-hidden'),'true');
  const chartRows=await chart.locator('.frequency-chart-row').evaluateAll(rows=>rows.map(row=>[row.querySelector('.frequency-chart-label').textContent,row.lastElementChild.textContent,row.querySelector('.frequency-chart-bar').style.width]));
  assert.equal(chartRows.length,frequencyRows.length);
  for(let i=0;i<frequencyRows.length;i++){assert.equal(chartRows[i][0],frequencyRows[i][0]);assert.equal(chartRows[i][1],`${frequencyRows[i][1]} (${frequencyRows[i][2]})`);assert.ok(Math.abs(parseFloat(chartRows[i][2])-Number(frequencyRows[i][1].replaceAll(',',''))*100/854)<0.001)}
  await largeFresh.page.setViewportSize({width:320,height:800});
  assert.ok(await chart.evaluate(el=>el.getBoundingClientRect().width<=window.innerWidth));
  await largeOpened.getByLabel('Choose a column').focus();
  assert.equal(await largeFresh.page.evaluate(()=>document.activeElement?.tagName),'SELECT');
  await largeFresh.page.setViewportSize({width:1280,height:800});

  for(let index=0;index<17;index++) {
    await largeOpened.getByText(`Page ${index+1} of 17`,{exact:false}).waitFor();
    await largeOpened.getByRole('region',{name:'Column summary'}).getByText('Total: 1,607 · Populated: 854 · Blank: 753',{exact:true}).waitFor();
    assert.deepEqual(await largeOpened.getByRole('table',{name:'Full-study frequencies'}).locator('tbody tr').first().locator('td').allTextContents(),['A & B','100','11.7%']);
    assert.equal(await largeOpened.locator('[data-testid=\"frequency-chart\"] .frequency-chart-row').count(),11);
    const visibleRows=await largeOpened.getByRole('table',{name:'Study rows'}).locator('tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.querySelectorAll('td'),cell=>cell.textContent)));
    const expectedRows=index===16 ? 7 : 100;
    assert.equal(visibleRows.length,expectedRows);
    assert.equal(visibleRows[0][1],`ResumableMarker${index*100+1}`);
    assert.equal(visibleRows[expectedRows-1][1],`ResumableMarker${index*100+expectedRows}`);
    if(index<16) { await largeOpened.getByRole('button',{name:'Next page'}).click(); await largeOpened.getByText(`Page ${index+2} of 17`,{exact:false}).waitFor(); assert.match(await largeFresh.page.evaluate(()=>document.activeElement?.textContent||''),new RegExp(`Page ${index+2} of 17`)); }
  }
  assert.equal(await largeOpened.getByRole('button',{name:'Next page'}).isDisabled(),true);
  await largeOpened.getByRole('button',{name:'Previous page'}).click();
  await largeOpened.getByText('Page 16 of 17',{exact:false}).waitFor();
  assert.equal(await largeOpened.getByRole('table',{name:'Study rows'}).locator('tbody tr').count(),100);
  assert.doesNotMatch(await largeOpened.innerText(),/ResumableMarker1607/);
  assert.equal(pageObservations.length,18);
  assert.deepEqual(pageObservations.map(p=>p.page),[...Array.from({length:17},(_,i)=>i),15]);
  assert.ok(pageObservations.every(p=>p.rows<=100 && p.keys.join(',')==='headers,id,kind,page,pageCount,rowCount,rows,start,title'));
  const browserStorage=await largeFresh.page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));
  assert.doesNotMatch(browserStorage,/ResumableMarker/);
  console.log(JSON.stringify({maxPageRows:Math.max(...pageObservations.map(p=>p.rows)),maxPageResponseBytes:Math.max(...pageObservations.map(p=>p.bytes)),pageResponses:pageObservations.length}));
  assert.equal(summaryObservations.length,1);
  console.log(JSON.stringify({summaryResponseBytes:summaryObservations[0].bytes,total:1607,populated:854,blank:753,firstPagePopulated:100,firstPageBlank:0}));
  await largeOpened.getByLabel('Choose a column').selectOption('1');
  await largeOpened.getByText('Total: 1,607 · Populated: 1,607 · Blank: 0',{exact:true}).waitFor();
  await largeOpened.getByText(/Frequencies unavailable: There are more than 512 distinct values/).waitFor();
  assert.equal(await largeOpened.locator('[data-testid=\"frequency-chart\"]').count(),0);
  await largeOpened.getByLabel('Choose a column').selectOption('4');
  await largeOpened.getByText(/Frequencies unavailable: A value exceeds 256 UTF-8 bytes/).waitFor();
  assert.equal(await largeOpened.locator('[data-testid=\"frequency-chart\"]').count(),0);
  await largeOpened.getByText('Total: 1,607 · Populated: 1,607 · Blank: 0',{exact:true}).waitFor();
  const manyResult=summaryObservations.find(item=>item.column===1), longResult=summaryObservations.find(item=>item.column===4);
  assert.deepEqual(manyResult.frequencies,{status:'unavailable',reason:'cardinality_limit'});
  assert.deepEqual(longResult.frequencies,{status:'unavailable',reason:'label_limit'});
  console.log(JSON.stringify({highCardinalityResponseBytes:manyResult.bytes,longLabelResponseBytes:longResult.bytes}));
  await largeFresh.page.route('**/.netlify/functions/owned-studies?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic summary error'})}),{times:1});
  await largeOpened.getByLabel('Choose a column').selectOption('2');
  await largeOpened.getByRole('alert').filter({hasText:'Synthetic summary error'}).waitFor();
  assert.doesNotMatch(await largeOpened.innerText(),/Populated: 854/);
  await largeOpened.getByLabel('Choose a column').selectOption('');
  await largeOpened.getByText('Choose a column to see counts for the entire study.').waitFor();
  await largeOpened.getByLabel('Choose a column').selectOption('3');
  await largeOpened.getByText('Total: 1,607 · Populated: 854 · Blank: 753',{exact:true}).waitFor();
  await largeFresh.page.route('**/.netlify/functions/owned-studies?*',async route=>{
    if(new URL(route.request().url()).searchParams.get('page')==='16') return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic page error'})});
    return route.continue();
  },{times:1});
  await largeOpened.getByRole('button',{name:'Next page'}).click();
  await largeLibrary.getByRole('status').filter({hasText:'Synthetic page error'}).waitFor();
  assert.equal(await largeLibrary.getByRole('region',{name:'Opened study'}).count(),0);
  await largeLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).click();
  await largeOpened.getByText('Page 1 of 17',{exact:false}).waitFor();
  await largeLibrary.getByRole('button',{name:'Open AlphaSynthetic',exact:true}).click();
  await largeOpened.getByRole('heading',{name:'AlphaSynthetic',exact:true}).waitFor();
  assert.equal(await largeOpened.getByRole('region',{name:'Column summary'}).count(),0);
  await largeLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).click();
  await largeOpened.getByText('Page 1 of 17',{exact:false}).waitFor();
  await largeOpened.getByRole('region',{name:'Column summary'}).getByText('Choose a column to see counts for the entire study.').waitFor();
  let releaseSummary, markSummaryEntered;
  const heldSummary=new Promise(resolve=>{releaseSummary=resolve;}), summaryEntered=new Promise(resolve=>{markSummaryEntered=resolve;});
  await largeFresh.page.route('**/.netlify/functions/owned-studies?*',async route=>{
    markSummaryEntered(); await heldSummary;
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:savedId,column:2,total:1607,populated:1607,blank:0})}).catch(()=>{});
  },{times:1});
  await largeOpened.getByLabel('Choose a column').selectOption('2');
  await summaryEntered;
  await largeOpened.getByRole('status').filter({hasText:'Calculating full-study counts'}).waitFor();
  await largeFresh.page.getByRole('navigation',{name:'Account session'}).getByRole('button',{name:'Sign out',exact:true}).click();
  await largeFresh.page.getByRole('navigation',{name:'Account session'}).getByText('Signed out',{exact:true}).waitFor();
  releaseSummary();
  assert.equal(await largeFresh.page.getByRole('region',{name:'Opened study'}).count(),0);
  assert.doesNotMatch(await largeFresh.page.locator('body').innerText(),/Populated: 1,607/);
  await signIn(largeFresh.page,'b'); await library(largeFresh.page);
  const switchedLibrary=largeFresh.page.getByRole('region',{name:'Saved study library'});
  await switchedLibrary.getByRole('button',{name:'Open BetaSynthetic',exact:true}).waitFor();
  assert.equal(await switchedLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).count(),0);
  assert.equal(await switchedLibrary.getByRole('region',{name:'Column summary'}).count(),0);
  await largeFresh.context.close();
  const secondFresh=await newClient(appOrigin); await signIn(secondFresh.page,'b'); await library(secondFresh.page);
  const secondLibrary=secondFresh.page.getByRole('region',{name:'Saved study library'});
  await secondLibrary.getByRole('button',{name:'Open BetaSynthetic',exact:true}).waitFor();
  assert.equal(await secondLibrary.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).count(),0); await secondFresh.context.close();
  // An invalid large CSV is rejected before it can enter the library.
  const beforeInvalidLarge=chunkPositions.length;
  await page.getByRole('button',{name:'Import CSV',exact:true}).click(); dialog=page.getByRole('dialog',{name:'Import CSV'});
  const invalidLarge=Buffer.concat([large,Buffer.from('1601,"unterminated')]);
  await dialog.getByLabel('CSV file').setInputFiles({name:'InvalidLargeSynthetic.csv',mimeType:'text/csv',buffer:invalidLarge});
  await dialog.getByRole('alert').filter({hasText:'Invalid CSV'}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Save study'}).count(),0); assert.equal(chunkPositions.length,beforeInvalidLarge);
  await dialog.getByRole('button',{name:'Close local import'}).click();
  // A second interrupted upload can be canceled, leaving no study in the library.
  dropChunk=true;
  await page.getByRole('button',{name:'Import CSV',exact:true}).click(); dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'CanceledSynthetic.csv',mimeType:'text/csv',buffer:large});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor(); await dialog.getByRole('button',{name:'Save study',exact:true}).click();
  await dialog.getByRole('alert').filter({hasText:'Synthetic interrupted upload'}).waitFor();
  await dialog.getByRole('button',{name:'Cancel interrupted upload'}).click();
  await dialog.getByRole('alert').filter({hasText:'Interrupted upload canceled'}).waitFor();
  await dialog.getByRole('button',{name:'Close local import'}).click();
  await dialog.getByRole('alert',{name:'Discard local import'}).getByRole('button',{name:'Discard import and close'}).click();
  await page.reload({waitUntil:'domcontentloaded'}); await signIn(page,'a'); await library(page);
  await page.getByRole('region',{name:'Saved study library'}).getByRole('button',{name:'Open ResumeSynthetic',exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Saved study library'}).getByRole('button',{name:'Open CanceledSynthetic'}).count(),0);
  assert.equal(await page.getByRole('region',{name:'Saved study library'}).getByRole('button',{name:'Open InvalidLargeSynthetic'}).count(),0);
  await runCrossTabSmoke({page,signIn,library});
  await runCheckpointGSmoke({page});
  await runRestoreCopySmoke({page,signIn,library,newClient,appOrigin});
  await runCheckpointJSmoke({page,signIn,library});
  await runCheckpointLSmoke({page,signIn,library});
  await runCheckpointKSmoke({page,signIn,library,dbUrl:process.env.NETLIFY_DB_URL,tokens});
  console.log(JSON.stringify({syntheticCsvBytes:large.length,resumedAt:resumedFrom,rows:1607}));
  await nav.getByRole('button',{name:'Sign out',exact:true}).click();
  await nav.getByText('Signed out',{exact:true}).waitFor(); assert.equal(await page.getByRole('region',{name:'Saved study library'}).count(),0);
  assert.doesNotMatch(await page.locator('body').innerText(),/AlphaSynthetic|BetaSynthetic|GammaSynthetic|AlphaMarker|BetaMarker|GammaMarker/);
  await primary.context.close();
  // Flag-off runs normal Explore controls even with a synthetic adapter injected.
  process.env.VITE_STAGING_SESSION_ADAPTER='0'; process.env.VITE_SERVER_STUDY_LIBRARY='0'; process.env.VITE_SUPABASE_STUDY_LIBRARY='0';
  let standardOrigin;
  if (staticMode) {
    standard=createHttpServer((req,res)=>void serveStatic(req,res,defaultArtifact).catch(()=>res.writeHead(500).end()));
    standard.listen(0,'127.0.0.1'); await once(standard,'listening');
    standardOrigin=`http://127.0.0.1:${standard.address().port}`;
  } else {
    standard=await createViteServer({root:process.cwd(),cacheDir:join(cache,'default'),server:{host:'127.0.0.1',port:0},logLevel:'error'}); await standard.listen();
    standardOrigin=`http://127.0.0.1:${standard.httpServer.address().port}`;
  }
  const normal=await newClient(standardOrigin); await normal.page.getByRole('button',{name:'Import local CSV or SPSS'}).waitFor();
  assert.equal(await normal.page.getByRole('navigation',{name:'Account session'}).count(),0);
  assert.equal(await normal.page.getByRole('region',{name:'Study history'}).count(),0);
  const defaultServiceRequests=[];
  normal.page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/.netlify/functions/')) defaultServiceRequests.push(request.url()); });
  await normal.page.getByRole('button',{name:'Import local CSV or SPSS'}).click();
  const localDialog=normal.page.getByRole('dialog',{name:'Import a CSV in this browser'});
  await localDialog.getByLabel('CSV file').setInputFiles({name:'DefaultSynthetic.csv',mimeType:'text/csv',buffer:Buffer.from('case_id,marker\n1,DefaultMarker\n2,DefaultMarkerTwo\n')});
  await localDialog.getByRole('region',{name:'Parsed study'}).waitFor();
  await localDialog.getByRole('button',{name:'Add study to workspace'}).click();
  await localDialog.getByText('The complete study was added and saved in this browser.').waitFor();
  await localDialog.getByRole('button',{name:'Close local import'}).click();
  await normal.page.reload({waitUntil:'domcontentloaded'});
  await normal.page.getByRole('button',{name:/Study library/}).click();
  const defaultCard=normal.page.locator('.workspace-dataset-card').filter({has:normal.page.getByRole('heading',{name:'DefaultSynthetic',exact:true})});
  await defaultCard.waitFor(); assert.match(await defaultCard.innerText(),/Rows\s*2/i);
  assert.match(await normal.page.evaluate(()=>JSON.stringify(Object.fromEntries(Object.entries(localStorage)))),/DefaultMarker/);
  assert.deepEqual(defaultServiceRequests,[]);
  assert.equal(await normal.page.getByRole('region',{name:'Study history',exact:true}).count(),0);
  if (staticMode) { assert.ok(staticJsOrigins.has(appOrigin), 'Opted-in static JavaScript was not requested'); assert.ok(staticJsOrigins.has(standardOrigin), 'Default static JavaScript was not requested'); }
  await normal.context.close(); if (staticMode) await new Promise(resolve=>standard.close(resolve)); else await standard.close(); standard=undefined;
  assert.deepEqual(issues,[]);assert.deepEqual(blocked,[]);
  const coverageChecks = ['committed lost acknowledgement persists opaque handle','dialog close and reopen','reload preserves recovery','second account cannot recover prior owner save','second account normal save','switch back recovers original study once','expired server recovery is not resolved','uncommitted request not recovered','file can be reselected without automatic save','sign-out hides content','default-off local behavior','bounded quoted UTF-8 CSV save and fresh-context reopen','invalid CSV creates no study','fresh second account sees its own library','large upload interruption and resume from confirmed offset','different reselected file rejected','lost finalization acknowledgement recovered after same-tab reload without re-upload','fresh owner reopens large study page by page including a short final page and previous page','page responses contain only current rows and bounded sizes','exact top ten frequencies, ties and Other differ from first page and stay unchanged during paging','high cardinality and long labels preserve completeness counts','summary uses bounded responses, honors ownership, and clears on error, study change and account switch','empty library, page error and sign-out clear the review','second owner does not see large study','invalid large CSV rejected before staging','canceled upload creates no study'];
  summary={result:'passed',browser:browser.version(),testCount:coverageChecks.length,coverageChecks,uiSource:staticMode?'packaged static builds':'Vite source',functionSource:artifact?'packaged rehearsal function':'source function',auth:'real disposable local Supabase Auth v2.197.0 with ES256',externalRequests:blocked,errors:issues};

} finally {
  let authCleanupFailed = false;
  if(browser)await browser.close();
  if(standard) { if (staticMode) await new Promise(resolve=>standard.close(resolve)); else await standard.close(); }
  if(production)await new Promise(resolve=>production.httpServer.close(resolve));
  if(server)await new Promise(resolve=>server.close(resolve));
  if(vite)await vite.close();
  if(authStarted)try { docker('rm','-f',authInstance); } catch { authCleanupFailed = docker('ps','-a','--filter',`name=^/${authInstance}$`,'--format','{{.Names}}') === authInstance; }
  if(started)await delay(11000);
  if(started){
    try { docker('rm','-f',instance); }
    catch (error) {
      // A crashed --rm container may already be gone; otherwise do not report
      // a clean rehearsal while its disposable database is still present.
      if (docker('ps','-a','--filter',`name=^/${instance}$`,'--format','{{.Names}}') === instance) throw error;
    }
  }
  await rm(cache,{recursive:true,force:true});
  if(authCleanupFailed) throw new Error('Disposable Auth container cleanup failed');
}
console.log(JSON.stringify(summary,null,2));
