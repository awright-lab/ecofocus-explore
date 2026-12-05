import { expect, it, vi } from 'vitest';
import { crossTabBatchedCsv } from '../batched-cross-tab';
const owner={issuer:'synthetic',subject:'a'}, id='synthetic-id';
const saved=(rowCount:number)=>({study:{rowCount,width:2,header:['One','Two']}});
function fixture(batches: Array<Array<[string,string]>>) {
 const pairs=batches.flat(), valid=pairs.filter(([a,b])=>!!a && !!b).length;
 const query=vi.fn(async (sql:string,args:unknown[])=>{
  if(sql.includes('as total')) return {rows:[{total:pairs.length,valid,invalid:0}]};
  if(sql.includes('as row_value')) return {rows:(batches[Number(args[5])]??[]).map(([row_value,column_value])=>({row_value,column_value}))};
  throw Error('Unexpected SQL');
 });
 return {pool:{query},query};
}
it('returns exact complete-pair counts from every stored batch and keeps blank pairs separate',async()=>{
 const f=fixture([[['B','X'],['','X'],['A','Y']],[['A','X'],['B','X'],['A','']]]);
 expect(await crossTabBatchedCsv(f.pool,owner,id,saved(6),0,1)).toEqual({id,rowColumn:0,columnColumn:1,total:6,valid:4,missing:2,crosstab:{status:'available',rows:['A','B'],columns:['X','Y'],counts:[[1,1],[2,0]]}});
 expect(f.query).toHaveBeenCalledTimes(3);
 for(const call of f.query.mock.calls) expect(call[1].slice(0,3)).toEqual([id,'synthetic','a']);
});
it('reports honest overflow while retaining whole-study pair totals',async()=>{
 const f=fixture([Array.from({length:13},(_,i)=>[`category-${i}`,'x'] as [string,string]),[['','x']]]);
 expect(await crossTabBatchedCsv(f.pool,owner,id,saved(14),0,1)).toMatchObject({total:14,valid:13,missing:1,crosstab:{status:'unavailable',reason:'category_limit'}});
});
it('rejects long labels and invalid selected columns, and permits an all-missing base',async()=>{
 const f=fixture([[['x'.repeat(257),'y']]]);
 expect(await crossTabBatchedCsv(f.pool,owner,id,saved(1),0,1)).toMatchObject({crosstab:{status:'unavailable',reason:'label_limit'}});
 await expect(crossTabBatchedCsv(f.pool,owner,id,saved(1),0,0)).rejects.toThrow('Invalid study columns');
 const empty=fixture([[['','x'],['a','']]]);
 expect(await crossTabBatchedCsv(empty.pool,owner,id,saved(2),0,1)).toMatchObject({valid:0,missing:2,crosstab:{status:'available',rows:[],columns:[],counts:[]}});
});
it('fails closed when a saved selected cell is not a string',async()=>{
 const pool={query:vi.fn(async()=>({rows:[{total:1,valid:1,invalid:1}]}))};
 await expect(crossTabBatchedCsv(pool,owner,id,saved(1),0,1)).rejects.toThrow('Invalid saved study');
});
