import { expect, it, vi } from 'vitest';
import { copyBatchedStudy } from '../batched-study-copy';
const source='c7e7e399-2788-40d7-87e6-cf0fd1682222', key='c7e7e399-2788-40d7-87e6-cf0fd1683333', result='c7e7e399-2788-40d7-87e6-cf0fd1684444';
const owner={issuer:'synthetic',subject:'a'}, body={sourceId:source,operationKey:key,title:'Copy'};
it('rejects malformed keys before reaching the database',async()=>{
 const connect=vi.fn(); const response=await copyBatchedStudy({connect},owner,{...body,operationKey:'bad'});
 expect(response.statusCode).toBe(400);expect(connect).not.toHaveBeenCalled();
});
it('returns the original ID for the same owner key and rejects a changed request without copying',async()=>{
 const calls:string[]=[];
 const client={query:vi.fn(async(sql:string)=>{calls.push(sql);if(sql.includes('select source_id,title,copy_id'))return {rows:[{source_id:source,title:'Copy',copy_id:result}]};return {rows:[]};}),release:vi.fn()};
 expect(JSON.parse((await copyBatchedStudy({connect:async()=>client},owner,body)).body)).toEqual({id:result});
 expect((await copyBatchedStudy({connect:async()=>client},owner,{...body,title:'Other'})).statusCode).toBe(409);
 expect(calls.some(sql=>sql.includes('insert into'))).toBe(false);expect(client.release).toHaveBeenCalledTimes(2);
});
it('rolls back if a bounded batch write fails',async()=>{
 const statements:string[]=[];const client={release:vi.fn(),query:vi.fn(async(sql:string)=>{
  statements.push(sql);
  if(sql.includes('select source_id,title,copy_id'))return {rows:[]};
  if(sql.includes('select count(*)::int as total from'))return {rows:[{total:0}]};
  if(sql.includes('select id,study,file_name'))return {rows:[{id:source,file_name:'synthetic.csv',study:{batchedCsv:true,header:['A'],width:1,rowCount:1,importedAt:'2026-01-01T00:00:00.000Z'}}]};
  if(sql.includes('select file_size as source_bytes'))return {rows:[{source_bytes:65537}]};
  if(sql.includes('select count(*)::int as total, coalesce(max'))return {rows:[{total:1,last:0}]};
  if(sql.includes('select rows from'))return {rows:[{rows:[['value']]}]};
  if(sql.includes('insert into') && sql.includes('resumable_study_batches'))throw Error('synthetic failure');
  return {rows:[]};
 })};
 const response=await copyBatchedStudy({connect:async()=>client},owner,body);
 expect(response.statusCode).toBe(400);expect(statements).toContain('rollback');expect(statements.some(x=>x.includes('insert into') && x.includes('batched_copy_receipts'))).toBe(false);expect(client.release).toHaveBeenCalledOnce();
});
