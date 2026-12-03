import { expect, it, vi } from 'vitest';
import { lookupBatchedCopy } from '../batched-copy-recovery';
const key='c7e7e399-2788-40d7-87e6-cf0fd1682222', copy='c7e7e399-2788-40d7-87e6-cf0fd1683333';
it('performs one owner-scoped read and returns an ID or an indistinguishable absent result',async()=>{
 const query=vi.fn(async(_sql:string,args:unknown[])=>({rows:args[1]==='owner-a'?[{id:copy}]:[]}));
 expect(await lookupBatchedCopy({query},{issuer:'synthetic',subject:'owner-a'},key)).toEqual({id:copy});
 expect(await lookupBatchedCopy({query},{issuer:'synthetic',subject:'owner-b'},key)).toEqual({id:null});
 expect(query).toHaveBeenCalledTimes(2);
 expect(query.mock.calls[0][1]).toEqual(['synthetic','owner-a',key]);
 expect(query.mock.calls[0][0]).toMatch(/^select /i);expect(query.mock.calls[0][0]).toContain("interval '15 minutes'");
 await expect(lookupBatchedCopy({query},{issuer:'synthetic',subject:'owner-a'},'bad')).rejects.toThrow('Invalid copy recovery key');expect(query).toHaveBeenCalledTimes(2);
});
