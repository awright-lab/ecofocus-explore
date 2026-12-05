import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { localResumable, reopenBatchedCsv, summarizeBatchedCsv } from '../resumable-study-local';

const owner = { issuer: 'synthetic', subject: 'owner-a' };
function fixture(csv: string, failBatch = false) {
  const bytes = Buffer.from(csv), id = randomUUID();
  const chunks = Array.from({ length: Math.ceil(bytes.length / 16384) }, (_, i) => bytes.subarray(i * 16384, (i + 1) * 16384));
  const upload = { file_name: 'synthetic.csv', file_size: bytes.length, received: bytes.length, study_id: null };
  const committed: { studies: unknown[]; batches: string[][][]; revisions: unknown[]; studyId: string | null } = { studies: [], batches: [], revisions: [], studyId: null };
  let pending: typeof committed;
  const client = {
    async query(sql: string, args: any[] = []) {
      if (sql === 'begin') { pending = { studies: [], batches: [], revisions: [], studyId: null }; return { rows: [] }; }
      if (sql === 'rollback') return { rows: [] };
      if (sql === 'commit') { committed.studies.push(...pending.studies); committed.batches.push(...pending.batches); committed.revisions.push(...pending.revisions); committed.studyId = pending.studyId; if (pending.studyId) upload.study_id = pending.studyId as any; return { rows: [] }; }
      if (sql.includes('select * from') && sql.includes('resumable_uploads')) return { rows: args[0] === id && args[1] === owner.issuer && args[2] === owner.subject ? [upload] : [] };
      if (sql.includes('select bytes from')) return { rows: chunks[args[1] / 16384] ? [{ bytes: chunks[args[1] / 16384] }] : [] };
      if (sql.includes('insert into') && sql.includes('resumable_study_batches')) { if (failBatch && pending.batches.length === 1) throw new Error('synthetic failure'); pending.batches.push(JSON.parse(args[2])); return { rows: [] }; }
      if (sql.includes('insert into') && sql.includes('batched_study_revisions')) {pending.revisions.push(args);return {rows:[{revision_id:args[3]}]};}
      if (sql.includes('insert into') && sql.includes('resumable_studies')) { pending.studies.push(args); return { rows: [] }; }
      if (sql.includes('update') && sql.includes('resumable_uploads')) { pending.studyId = args[1]; return { rows: [] }; }
      throw new Error(`Unexpected query: ${sql}`);
    }, release() {}
  };
  const invoke = (who = owner) => localResumable({ connect: async () => client }, who, { body: JSON.stringify({ action: 'finalize', id }) });
  return { invoke, committed };
}
const valid = 'id,value\n' + Array.from({ length: 250 }, (_, i) => `${i},synthetic-${i}\n`).join('');

describe('local resumable finalization', () => {
  it('commits bounded batches once and excludes another owner', async () => {
    const f = fixture(valid);
    expect((await f.invoke({ ...owner, subject: 'owner-b' })).statusCode).toBe(404);
    const first = await f.invoke(); expect(first.statusCode).toBe(200);
    const second = await f.invoke(); expect(JSON.parse(second.body).id).toBe(JSON.parse(first.body).id);
    expect(f.committed.studies).toHaveLength(1);
    expect(f.committed.revisions).toHaveLength(1);
    expect(f.committed.batches.map(batch => batch.length)).toEqual([100, 100, 50]);
    expect(f.committed.batches.flat()[249]).toEqual(['249', 'synthetic-249']);
    expect(f.committed.batches.every(batch => Buffer.byteLength(JSON.stringify(batch)) <= 256 * 1024)).toBe(true);
  });
  it('leaves no study on an invalid late row or a write failure after a batch', async () => {
    for (const f of [fixture(valid + '251,"unterminated'), fixture(valid, true)]) {
      expect((await f.invoke()).statusCode).toBe(400);
      expect(f.committed.studies).toHaveLength(0);
      expect(f.committed.batches).toHaveLength(0);
      expect(f.committed.revisions).toHaveLength(0);
      expect(f.committed.studyId).toBeNull();
    }
  });
  it('rejects a single row that cannot fit the batch byte budget', async () => {
    const field='x'.repeat(128 * 1024);
    const f=fixture(`a,b\n${field},${field}\n`);
    expect((await f.invoke()).statusCode).toBe(400);
    expect(f.committed.studies).toHaveLength(0);
    expect(f.committed.batches).toHaveLength(0);
  });
  it('returns only the selected batch and reconstructs extra columns for older studies', async () => {
    const id=randomUUID();
    const saved={title:'synthetic',study:{header:['name'],rowCount:2}};
    const pool={query:async(sql:string,args:unknown[])=>{
      expect(args.slice(0,3)).toEqual([id,owner.issuer,owner.subject]);
      if(sql.includes('count(*)')) return {rows:[{pages:2,last:1,total:2,start:1}]};
      if(sql.includes('max(jsonb_array_length')) return {rows:[{width:2}]};
      return {rows:[{rows:[['two','extra']]}]};
    }};
    const page=await reopenBatchedCsv(pool,owner,id,saved,1);
    expect(page.headers).toEqual(['name','Column 2']);
    expect(page.rows).toEqual([['two','extra']]);
    expect(page.start).toBe(1);
  });
  it('rejects pages beyond the end before reading a batch', async () => {
    let queries=0;
    const pool={query:async()=>{queries++; return {rows:[{pages:2,last:1,total:2,start:2}]};}};
    await expect(reopenBatchedCsv(pool,owner,randomUUID(),{title:'synthetic',study:{header:['value'],width:1,rowCount:2}},2)).rejects.toThrow('Invalid saved page');
    expect(queries).toBe(1);
  });
  it('uses an owner-scoped aggregate and returns only validated totals', async () => {
    const id=randomUUID(), queries:string[]=[];
    const pool={query:async(sql:string,args:unknown[])=>{
      queries.push(sql);
      expect(sql).toContain('s.owner_issuer=$2 and s.owner_subject=$3');
      if(sql.includes('filter (where')) {expect(args).toEqual([id,owner.issuer,owner.subject,1]);return {rows:[{total:3,populated:1}]};}
      expect(args).toEqual([id,owner.issuer,owner.subject,1,0]);
      return {rows:[{value:'x'},{value:''},{value:''}]};
    }};
    const saved={study:{width:2,header:['id','value'],rowCount:3}};
    expect(await summarizeBatchedCsv(pool,owner,id,saved,1)).toEqual({id,column:1,total:3,populated:1,blank:2,frequencies:{status:'available',entries:[{label:'x',count:1}],other:0}});
    await expect(summarizeBatchedCsv(pool,owner,id,saved,2)).rejects.toThrow('Invalid study column');
    expect(queries).toHaveLength(2);
  });
  it('groups exact values with bytewise ties and bounds distinct values and labels', async () => {
    const id=randomUUID(), saved=(n:number)=>({study:{width:1,header:['value'],rowCount:n}});
    function poolFor(values:string[]) { return {query:async(sql:string,args:unknown[])=>sql.includes('filter (where') ? {rows:[{total:values.length,populated:values.filter(Boolean).length}]} : {rows:values.slice(Number(args[4])*100,(Number(args[4])+1)*100).map(value=>({value}))}}; }
    const ties=['z','a',...Array.from({length:11},(_,i)=>`v${String(i).padStart(2,'0')}`),''];
    const result=await summarizeBatchedCsv(poolFor(ties),owner,id,saved(ties.length),0);
    expect(result.frequencies).toEqual({status:'available',entries:['a',...Array.from({length:9},(_,i)=>`v${String(i).padStart(2,'0')}`)].map(label=>({label,count:1})),other:3});
    const many=Array.from({length:513},(_,i)=>`v${i}`);
    const atLimit=await summarizeBatchedCsv(poolFor(many.slice(0,512)),owner,id,saved(512),0);
    expect(atLimit.frequencies.status).toBe('available');
    const excessive=await summarizeBatchedCsv(poolFor(many),owner,id,saved(many.length),0);
    expect(excessive.populated).toBe(513);expect(excessive.frequencies).toEqual({status:'unavailable',reason:'cardinality_limit'});
    const long=['x'.repeat(257)];
    const oversized=await summarizeBatchedCsv(poolFor(long),owner,id,saved(1),0);
    expect(oversized.populated).toBe(1);expect(oversized.frequencies).toEqual({status:'unavailable',reason:'label_limit'});
    const manyBytes=Array.from({length:512},(_,i)=>`${String(i).padStart(3,'0')}${'x'.repeat(126)}`);
    const overBudget=await summarizeBatchedCsv(poolFor(manyBytes),owner,id,saved(manyBytes.length),0);
    expect(overBudget.frequencies).toEqual({status:'unavailable',reason:'distinct_bytes_limit'});
    const blank=await summarizeBatchedCsv(poolFor(['','','']),owner,id,saved(3),0);
    expect(blank.frequencies).toEqual({status:'available',entries:[],other:0});
  });
  it('refuses a summary if the stored total is incomplete', async () => {
    const pool={query:async()=>({rows:[{total:2,populated:1}]})};
    await expect(summarizeBatchedCsv(pool,owner,randomUUID(),{study:{width:1,header:['value'],rowCount:3}},0)).rejects.toThrow('Invalid saved study');
  });
});
