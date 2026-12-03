// Local packaging evidence only. This deliberately does not create a Netlify
// configuration, deployment manifest, lockfile or host-deployable artifact.
import { mkdtemp, mkdir, readFile, readdir, writeFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { build as bundleFunction } from 'esbuild';
import { build as viteBuild } from 'vite';

const optIn = process.argv.length === 3 && process.argv[2] === '--with-loopback-opt-in';
if (process.argv.length !== 2 && !optIn) throw new Error('Only --with-loopback-opt-in is accepted.');
const root = resolve(process.cwd());
const input = await readFile(join(root, 'netlify/functions/owned-studies.ts'), 'utf8');
for (const name of await readdir(root)) if (/^\.env(?:$|\.(?!example$))/.test(name)) throw new Error('Remove project dotenv files from this isolated worktree before building.');
// Do not let any caller-provided Vite environment or dotenv configure a build.
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];
process.env.NODE_ENV = 'production';
function replaceExactly(source, from, to) {
  if (source.split(from).length !== 2) throw new Error('The reviewed service changed; packaging stopped.');
  return source.replace(from, to);
}
let code = input.replace('./resumable-study-local', './netlify/functions/resumable-study-local');
code = replaceExactly(code, '../../shared/studyAuthConfig', './shared/studyAuthConfig');
code = replaceExactly(code, './batched-cross-tab', './netlify/functions/batched-cross-tab');
code = replaceExactly(code, './batched-study-copy', './netlify/functions/batched-study-copy');
code = replaceExactly(code, './batched-copy-recovery', './netlify/functions/batched-copy-recovery');
code = replaceExactly(code, './owner-study-listing', './netlify/functions/owner-study-listing');
code = replaceExactly(code, './batched-study-history', './netlify/functions/batched-study-history');
code = replaceExactly(code, 'import { getDatabase } from "@netlify/database";\n', '');
code = replaceExactly(code, 'let database: ReturnType<typeof getDatabase> | undefined;\n', '');
code = replaceExactly(code,
  '    const pool = supabase\n      ? (studyPool ??= new pg.Pool({ connectionString, max: 2 }))\n      : (database ??= getDatabase()).pool;',
  '    if (!supabase) return unavailable();\n    const pool = (studyPool ??= new pg.Pool({ connectionString, max: 2 }));');
code = replaceExactly(code,
  'export const handler: Handler = async event => {',
  `export const handler: Handler = async event => {
  // This generated artifact can only talk to a disposable loopback database.
  try {
    const url = new URL(process.env.STUDY_DATABASE_URL || "");
    if (process.env.EXPLORE_REHEARSAL_LOCAL !== "1" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return unavailable();
  } catch { return unavailable(); }`);
if (code.includes('@netlify/database') || code.includes('getDatabase(')) throw new Error('Legacy database dependency remains.');
const artifact = await mkdtemp(join(tmpdir(), 'ecofocus-local-preview-'));
async function verifyBuildTree(path) {
  for (const name of await readdir(path)) {
    if (/^\.env|^\.git$|^node_modules$|^netlify$|^netlify\.toml$|^functions$|^package(?:-lock)?\.json$|\.sql$/i.test(name)) throw new Error('Unexpected file in built assets.');
    const child = join(path, name), stat = await lstat(child);
    if (stat.isSymbolicLink()) throw new Error('Symlinks are not allowed in built assets.');
    if (stat.isDirectory()) await verifyBuildTree(child);
    else if (!stat.isFile()) throw new Error('Unexpected non-file in built assets.');
  }
}
async function treeHash(path) {
  const entries = [];
  async function visit(dir) {
    for (const name of (await readdir(dir)).sort()) {
      const child=join(dir,name), stat=await lstat(child);
      if (stat.isDirectory()) await visit(child);
      else entries.push({ path: relative(path,child), hash: createHash('sha256').update(await readFile(child)).digest('hex') });
    }
  }
  await visit(path);
  return { hash: createHash('sha256').update(JSON.stringify(entries)).digest('hex'), files: entries.length };
}
async function makePackage(name, enabled) {
  const packageRoot = join(artifact,name), dist=join(packageRoot,'dist');
  await mkdir(join(packageRoot,'functions'),{recursive:true});
  let rewritten = false;
  const localAuthPlugin = {
    name: 'loopback-rehearsal-auth-only', enforce:'pre',
    transform(source,id) {
      if (!enabled || !id.replace(/\\/g,'/').endsWith('/src/features/sessionAdapter/SupabaseStudyGate.tsx')) return null;
      const before='  const client = createClient(project, key, isLocalResumableMode() ? { auth: { persistSession: false } } : undefined);';
      const after=`  const transport = (() => {
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
    if (!local || window.location.protocol !== "http:") throw new Error("Local rehearsal requires loopback HTTP.");
    return window.location.origin;
  })();
  const client = createClient(transport, key, isLocalResumableMode() ? { auth: { persistSession: false } } : undefined);`;
      rewritten = true;
      return {code:replaceExactly(source,before,after), map:null};
    },
  };
  await viteBuild({configFile:join(root,'vite.config.ts'), envFile:false, plugins:[localAuthPlugin],
    define:{'import.meta.env.VITE_RESUMABLE_LOCAL':JSON.stringify(enabled?'1':''), 'import.meta.env.VITE_SUPABASE_STUDY_LIBRARY':JSON.stringify(enabled?'1':''),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify(enabled?'sb_publishable_synthetic_local_only':''), 'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(enabled?'https://synthetic.example.invalid':'')},
    build:{outDir:dist,emptyOutDir:true},logLevel:'error'});
  if (enabled && !rewritten) throw new Error('Local Auth rewrite was not applied.');
  await verifyBuildTree(dist);
  await bundleFunction({ stdin: { contents: code, resolveDir: root, sourcefile: 'owned-studies.ts', loader: 'ts' }, outfile: join(packageRoot, 'functions/owned-studies.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['pg-native'], logLevel: 'silent' });
  const files=await readdir(join(packageRoot,'functions'));
  if (files.length!==1 || files[0]!=='owned-studies.cjs') throw new Error('Unexpected function in local artifact.');
  if ((await readFile(join(packageRoot,'functions/owned-studies.cjs'),'utf8')).includes('@netlify/database')) throw new Error('Netlify Database remained in the bundle.');
  await writeFile(join(packageRoot,'LOCAL_ONLY.txt'), 'Local loopback-only packaging proof. Not approved or configured for hosted deployment.\n');
  return {path:packageRoot,...await treeHash(dist)};
}
const defaultArtifact=await makePackage('default',false);
const optInArtifact=optIn ? await makePackage('loopback-opt-in',true) : null;
if (optInArtifact && defaultArtifact.hash===optInArtifact.hash) throw new Error('Expected distinct default and opt-in builds.');
console.log(JSON.stringify({result:'local-only artifacts prepared',defaultArtifact,optInArtifact,functions:['owned-studies.cjs'],migrations:'not included',netlifyDatabase:'not included',netlifyConfig:'not included',legacyFunctions:'not included'}));
