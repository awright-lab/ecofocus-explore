import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const pg = createRequire(import.meta.url)('pg');
import { localResumable, reopenBatchedCsv } from '../resumable-study-local';

// Explicit disposable loopback database only. Never point this suite at hosted data.
const url=process.env.RESUMABLE_BOUNDARY_TEST_DATABASE_URL;
const owner={issuer:'synthetic-boundary',subject:'account-a'};
describe.skipIf(!url)('synthetic resumable durability boundaries on PostgreSQL',()=>{
  let pool:InstanceType<typeof pg.Pool>;
  beforeAll(async()=>{
    const target=new URL(url!);
    if(target.hostname!=='127.0.0.1'||target.pathname!=='/synthetic') throw Error('Requires disposable 127.0.0.1/synthetic database.');
    pool=new pg.Pool({connectionString:url});
    await pool.query('create schema explore_study_private');
    await pool.query('create role explore_study_service');
    await pool.query(await readFile('docs/validation/resumable-csv/local-schema.sql','utf8'));
    await pool.query(await readFile('docs/validation/resumable-csv/revision-schema.sql','utf8'));
  });
  afterAll(async()=>{await pool?.end();});
  const send=async (body:unknown)=>localResumable(pool,owner,{body:JSON.stringify(body)});
  const start=async(bytes:Buffer)=>{
    const manifest=Array.from({length:Math.ceil(bytes.length/16384)},(_,i)=>createHash('sha256').update(bytes.subarray(i*16384,(i+1)*16384)).digest('hex'));
    return send({action:'start',name:'synthetic.csv',size:bytes.length,manifest});
  };
  const chunk=async(id:string, bytes:Buffer, position:number)=>send({action:'chunk',id,position,data:bytes.subarray(position,position+16384).toString('base64')});
  const stage=async(bytes:Buffer)=>{
    const result=await start(bytes); expect(result.statusCode).toBe(200); const id=JSON.parse(result.body).id as string;
    for(let position=0;position<bytes.length;position+=16384) expect((await chunk(id,bytes,position)).statusCode).toBe(200);
    return id;
  };
  const counts=async()=>{const r=await pool.query('select (select count(*)::int from explore_study_private.resumable_studies) as studies, (select count(*)::int from explore_study_private.resumable_study_batches) as batches');return r.rows[0] as {studies:number;batches:number};};
  it('accepts exactly 512 KiB, rejects one byte more without a write, and freshly reopens',async()=>{
    const bytes=Buffer.from('v\n'+('x'.repeat(1022)+'\n').repeat(512)+'x'.repeat(509)+'\n');
    expect(bytes.length).toBe(524288);
    const before=await counts();
    const uploadsBefore=(await pool.query('select count(*)::int as n from explore_study_private.resumable_uploads')).rows[0].n;
    const rejected=await start(Buffer.concat([bytes,Buffer.from('x')])); expect(rejected.statusCode).toBe(400);
    expect(await counts()).toEqual(before);
    expect((await pool.query('select count(*)::int as n from explore_study_private.resumable_uploads')).rows[0].n).toBe(uploadsBefore);
    const id=await stage(bytes); let maxRss=process.memoryUsage().rss, maxHeap=process.memoryUsage().heapUsed;
    const sampler=setInterval(()=>{const m=process.memoryUsage();maxRss=Math.max(maxRss,m.rss);maxHeap=Math.max(maxHeap,m.heapUsed);},1);
    let done; try {done=await send({action:'finalize',id});} finally {clearInterval(sampler);}
    expect(done.statusCode).toBe(200); const studyId=JSON.parse(done.body).id;
    const fresh=new pg.Pool({connectionString:url});
    try {
      const saved=(await fresh.query('select title,study from explore_study_private.resumable_studies where id=$1',[studyId])).rows[0];
      const first=await reopenBatchedCsv(fresh,owner,studyId,saved,0), last=await reopenBatchedCsv(fresh,owner,studyId,saved,5);
      expect(first.rows).toHaveLength(100);expect(last.rows).toHaveLength(13);expect(saved.study.rowCount).toBe(513);
      expect(last.rows.at(-1)).toEqual(['x'.repeat(509)]);
    } finally {await fresh.end();}
    console.log(`synthetic 512 KiB finalization sampled Node process RSS=${maxRss} heapUsed=${maxHeap} bytes (1ms interval; excludes database and missed transient peaks)`);
  },30000);
  it('accepts the exact row JSON byte budget and rolls back one byte over',async()=>{
    const a='x'.repeat(131072), b='y'.repeat(131063);
    const valid=Buffer.from(`a,b\n${a},${b}\n`);
    expect(Buffer.byteLength(JSON.stringify([[a,b]]))).toBe(256*1024);
    const good=await stage(valid);expect((await send({action:'finalize',id:good})).statusCode).toBe(200);
    const before=await counts(); const bad=await stage(Buffer.from(`a,b\n${a},${b}y\n`));
    expect((await send({action:'finalize',id:bad})).statusCode).toBe(400);expect(await counts()).toEqual(before);
  },30000);
  it('rolls back late malformed input and serializes retries and concurrent finalization',async()=>{
    const before=await counts();
    const invalid=Buffer.from('v\n'+(('x'.repeat(1000)+'\n').repeat(250))+'"unterminated');
    const bad=await stage(invalid);expect((await send({action:'finalize',id:bad})).statusCode).toBe(400);expect(await counts()).toEqual(before);
    const malformedUtf8=Buffer.concat([Buffer.from('v\n'+(('x'.repeat(1000)+'\n').repeat(250))),Buffer.from([0xc3])]);
    const badUtf8=await stage(malformedUtf8);expect((await send({action:'finalize',id:badUtf8})).statusCode).toBe(400);expect(await counts()).toEqual(before);
    const bytes=Buffer.from('v\n'+('synthetic\n'.repeat(250)));const started=await start(bytes);const id=JSON.parse(started.body).id;
    const [firstChunk,replayedChunk]=await Promise.all([chunk(id,bytes,0),chunk(id,bytes,0)]);
    expect([firstChunk.statusCode,replayedChunk.statusCode]).toEqual([200,200]);
    const [first,retry]=await Promise.all([send({action:'finalize',id}),send({action:'finalize',id})]);
    expect([first.statusCode,retry.statusCode]).toEqual([200,200]);expect(JSON.parse(first.body).id).toBe(JSON.parse(retry.body).id);
    const after=await counts();expect(after.studies-before.studies).toBe(1);expect(after.batches-before.batches).toBe(3);
  },30000);
});
