import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { File } from 'node:buffer';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
// @ts-expect-error pg has no installed type declarations.
import pg from 'pg';

const fixture = vi.hoisted(() => ({ jwk: null as any, subject: '', token: '' }));
vi.mock('jose', async get => {
  const actual = await get<typeof import('jose')>();
  return { ...actual, createRemoteJWKSet: () => actual.createLocalJWKSet({ keys: [fixture.jwk] }) };
});
vi.mock('../../../shared/server/privatePreviewDatabase', async get => {
  const actual = await get<typeof import('../../../shared/server/privatePreviewDatabase')>();
  return { ...actual, privatePreviewPoolConfig: () => ({ connectionString: process.env.ALPHA_LOCAL_DATABASE_URL, options: '-c role=explore_alpha_study_service', max: 2 }) };
});
vi.mock('../../../src/features/sessionAdapter/sessionAdapter', async get => {
  const actual = await get<typeof import('../../../src/features/sessionAdapter/sessionAdapter')>();
  return { ...actual, isServerStudyLibraryMode: () => true, isLocalResumableMode: () => false,
    activeIdentity: () => ({ issuer, subject: fixture.subject, revision: 'local' }),
    injectedSessionAdapter: () => ({ getAccessToken: async () => fixture.token }) };
});
import handler from '../owned-studies';
import { listServerStudies, openServerStudy, saveServerStudy } from '../../../src/features/serverStudyLibrary/serverStudyLibrary';
import { importDatasetBuffer } from '../../../src/features/data/datasetImportModel';

const issuer = 'https://abcdefghijklmnopqrst.supabase.co/auth/v1';
const approved = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const alphaUrl = 'https://synthetic-alpha.netlify.app';
const context = { site: { name: 'synthetic-alpha' }, deploy: { context: 'production', published: true } } as any;

describe.skipIf(!process.env.ALPHA_LOCAL_DATABASE_URL)('dedicated alpha through Study client and local Postgres', () => {
  let db: pg.Pool, approvedToken: string, otherToken: string;
  beforeAll(async () => {
    const url = new URL(process.env.ALPHA_LOCAL_DATABASE_URL!);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/synthetic' || url.search || url.hash) throw Error('Only a disposable local synthetic DB is allowed.');
    db = new pg.Pool({ connectionString: url.href });
    await db.query('create role explore_study_service nologin');
    await db.query(await readFile('docs/validation/ownership-sql/synthetic-owned-schema.sql', 'utf8'));
    const migration = await readFile('docs/validation/study-alpha/alpha-role.sql', 'utf8');
    // Schema usage is initially denied to PUBLIC, but the migration grants usage
    // to alpha; it must catch latent PUBLIC privileges before that grant.
    await db.query('create table explore_study_private.unrelated_fixture (id int); grant select (id) on explore_study_private.unrelated_fixture to public');
    await expect(db.query(migration)).rejects.toThrow();
    await db.query('rollback');
    await db.query('drop table explore_study_private.unrelated_fixture');
    await db.query('grant references on explore_study_private.owned_studies to public');
    await expect(db.query(migration)).rejects.toThrow();
    await db.query('rollback');
    await db.query('revoke references on explore_study_private.owned_studies from public');
    await db.query(migration);
    const empty = await db.connect();
    try {
      await empty.query('set role explore_alpha_study_service');
      expect((await empty.query('select * from explore_study_private.owned_studies')).rowCount).toBe(0);
      await expect(empty.query("insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes) values ($1,$2,$3,'empty','{}','x.csv',decode('61','hex'))", [randomUUID(),issuer,approved])).rejects.toThrow();
    } finally { await empty.query('reset role'); empty.release(); }
    await db.query('insert into explore_alpha_private.approved_account (issuer,subject) values ($1,$2)', [issuer, approved]);
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    fixture.jwk = { ...await exportJWK(publicKey), kid: 'synthetic', alg: 'RS256', use: 'sig' };
    const sign = (sub: string) => new SignJWT({role:'authenticated'}).setProtectedHeader({alg:'RS256',kid:'synthetic'}).setIssuer(issuer).setAudience('authenticated').setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    [approvedToken, otherToken] = await Promise.all([sign(approved), sign(other)]);
    Object.assign(process.env, { EXPLORE_ALPHA_ENABLED:'1', EXPLORE_ALPHA_SITE_NAME:'synthetic-alpha', EXPLORE_ALPHA_ORIGIN:alphaUrl, EXPLORE_ALPHA_SUBJECTS:approved, EXPLORE_PR25_AUTH_PROVIDER:'insightcanvas-supabase', EXPLORE_PR25_AUTH_ISSUER:issuer, EXPLORE_PR25_POOLER_HOST:'synthetic', EXPLORE_PR25_STUDY_DATABASE_URL:'local-only' });
    const store = new Map<string,string>();
    vi.stubGlobal('sessionStorage', { get length(){return store.size;}, key:(i:number)=>Array.from(store.keys())[i] ?? null, getItem:(k:string)=>store.get(k) ?? null, setItem:(k:string,v:string)=>store.set(k,v), removeItem:(k:string)=>store.delete(k) });
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => handler(new Request(alphaUrl + path, init), context));
  });
  afterAll(async () => { vi.unstubAllGlobals(); await db?.end(); });
  it('saves and reopens synthetic CSV through the real Study client and handler, denies another identity and fails closed when disabled', async () => {
    fixture.subject = approved; fixture.token = approvedToken;
    const csv = 'brand,note\nAlpha,first\nBeta,second\n';
    const {dataset} = await importDatasetBuffer(new TextEncoder().encode(csv).buffer, 'small.csv');
    expect(dataset).toBeTruthy();
    const id = await saveServerStudy(dataset!, new File([csv], 'small.csv') as any, randomUUID());
    expect((await listServerStudies()).some(x => x.id === id)).toBe(true);
    const reopened = await openServerStudy(id);
    expect(reopened).toEqual(dataset);
    fixture.subject = other; fixture.token = otherToken;
    await expect(listServerStudies()).rejects.toThrow('Sign in required.');
    await expect(openServerStudy(id)).rejects.toThrow('Sign in required.');
    fixture.subject = approved; fixture.token = approvedToken;
    process.env.EXPLORE_ALPHA_ENABLED = '0';
    await expect(listServerStudies()).rejects.toThrow('Not found.');
    process.env.EXPLORE_ALPHA_ENABLED = '1';
    expect(await openServerStudy(id)).toEqual(dataset);
  });
  it('enforces one approved owner at the RLS layer even for direct role queries', async () => {
    await db.query("insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes) values ($1,$2,$3,'other','{}','x.csv',decode('61','hex'))", [randomUUID(),issuer,other]);
    // Simulate an unrelated permissive policy: the alpha restrictive policy must still apply.
    await db.query('create policy synthetic_public_permissive on explore_study_private.owned_studies for all to public using (true) with check (true)');
    const client = await db.connect();
    try {
      await client.query('set role explore_alpha_study_service');
      const rows = await client.query('select owner_subject from explore_study_private.owned_studies');
      expect(rows.rows).toEqual([{owner_subject: approved}]);
      await expect(client.query("insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes) values ($1,$2,$3,'synthetic','{}','x.csv',decode('61','hex'))", [randomUUID(),issuer,other])).rejects.toThrow();
      await expect(client.query("insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes) values ($1,$2,$3,'synthetic','{}','x.csv',decode('61','hex'))", [randomUUID(),'https://zzzzzzzzzzzzzzzzzzzz.supabase.co/auth/v1',approved])).rejects.toThrow();
      await expect(client.query('update explore_alpha_private.approved_account set subject=$1', [other])).rejects.toThrow();
      expect((await client.query('select has_table_privilege(current_user, $1, $2) allowed', ['explore_study_private.owned_studies','DELETE'])).rows[0].allowed).toBe(false);
    } finally { await client.query('reset role'); client.release(); }
  });
  it('rolls back only the dedicated role and its policies without deleting studies', async () => {
    await db.query(await readFile('docs/validation/study-alpha/alpha-role-rollback.sql', 'utf8'));
    expect((await db.query("select 1 from pg_roles where rolname='explore_alpha_study_service'")).rowCount).toBe(0);
    expect((await db.query("select 1 from pg_policies where schemaname='explore_study_private' and policyname like 'alpha_%'")).rowCount).toBe(0);
    expect((await db.query('select count(*)::int n from explore_study_private.owned_studies')).rows[0].n).toBe(2);
  });
});
