import { expect, it, vi } from 'vitest';
import { readBatchedHistory, recordInitialRevision } from '../batched-study-history';
const studyId='0f251a07-c191-4df0-8578-5f42a1a1d011', revisionId='0f251a07-c191-4df0-8578-5f42a1a1d012';
const owner={issuer:'synthetic',subject:'a'};
it('records one initial revision only for the owned batched study in the caller transaction',async()=>{
 const query=vi.fn().mockResolvedValue({rows:[{revision_id:revisionId}]});
 await recordInitialRevision({query},owner,studyId,123);
 expect(query).toHaveBeenCalledOnce();expect(query.mock.calls[0][0]).toMatch(/insert into .*batched_study_revisions/s);
 expect(query.mock.calls[0][1].slice(0,3)).toEqual([studyId,'synthetic','a']);
 expect(query.mock.calls[0][1].slice(4)).toEqual([123,'123']);
 query.mockResolvedValueOnce({rows:[]});await expect(recordInitialRevision({query},owner,studyId,123)).rejects.toThrow('could not be recorded');
 await expect(recordInitialRevision({query},owner,studyId,0)).rejects.toThrow('Invalid initial revision');
});
it('reads only scoped metadata and reports absent history without inventing a revision',async()=>{
 const query=vi.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{revision_id:null}]}).mockResolvedValueOnce({rows:[{revision_id:revisionId,label:'Initial revision',row_count:123,expected_rows:'123',created_at:'2026-12-03T01:02:03.000Z'}]});
 expect(await readBatchedHistory({query},owner,studyId)).toBeNull();
 expect(await readBatchedHistory({query},owner,studyId)).toEqual({studyId,status:'not_recorded',revisions:[]});
 expect(await readBatchedHistory({query},owner,studyId)).toEqual({studyId,status:'available',revisions:[{id:revisionId,label:'Initial revision',createdAt:'2026-12-03T01:02:03.000Z',rowCount:123}]});
 for(const [sql,args] of query.mock.calls){expect(sql).toMatch(/^select /);expect(sql).not.toMatch(/resumable_study_batches/);expect(args).toEqual([studyId,'synthetic','a']);}
});
it('fails closed on malformed revision metadata',async()=>{
 const query=vi.fn().mockResolvedValue({rows:[{revision_id:revisionId,label:'Initial revision',row_count:2,expected_rows:'3',created_at:'2026-12-03T01:02:03.000Z'}]});
 await expect(readBatchedHistory({query},owner,studyId)).rejects.toThrow('Invalid study history');
 await expect(readBatchedHistory({query},owner,'bad')).rejects.toThrow('Invalid study ID');
});
