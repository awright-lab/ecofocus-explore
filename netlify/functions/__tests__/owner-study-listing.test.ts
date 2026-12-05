import {expect,it,vi} from 'vitest';
import {InvalidStudyPage,listSavedStudiesPage} from '../owner-study-listing';
const owner={issuer:'synthetic',subject:'a'};
const sample=(i:number)=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,title:`Study ${i}`,cursor_time:'2026-12-03T12:00:00.123456Z',kind:'owned',collision:false});
it('returns bounded metadata and an opaque continuation with exact timestamp and fixed owner bindings',async()=>{
 const query=vi.fn().mockResolvedValueOnce({rows:[sample(3),sample(2),sample(1)]}).mockResolvedValueOnce({rows:[sample(1)]});const pool={query};
 const first=await listSavedStudiesPage(pool,owner,{limit:2,search:' %_ ',includeBatched:true,usePrivate:true});
 expect(first.studies).toEqual([{id:sample(3).id,title:'Study 3'},{id:sample(2).id,title:'Study 2'}]);expect(first.nextCursor).toEqual(expect.any(String));
 expect(query.mock.calls[0][1]).toEqual(['synthetic','a','%_',null,null,null,3]);expect(query.mock.calls[0][0]).toContain('strpos(lower(title),lower($3::text))');expect(query.mock.calls[0][0]).not.toContain('%_');
 const second=await listSavedStudiesPage(pool,owner,{limit:2,search:'%_',cursor:first.nextCursor!,includeBatched:true,usePrivate:true});expect(second.nextCursor).toBeNull();expect(query.mock.calls[1][1].slice(3,6)).toEqual(['2026-12-03T12:00:00.123456Z',sample(2).id,'owned']);
 await expect(listSavedStudiesPage(pool,{...owner,subject:'b'},{limit:2,search:'%_',cursor:first.nextCursor!,includeBatched:true,usePrivate:true})).rejects.toBeInstanceOf(InvalidStudyPage);
 await expect(listSavedStudiesPage(pool,owner,{limit:2,search:'different',cursor:first.nextCursor!,includeBatched:true,usePrivate:true})).rejects.toBeInstanceOf(InvalidStudyPage);
});
it('rejects malformed or excessive requests before a query and does not widen legacy mode',async()=>{
 const pool={query:vi.fn()};
 for(const opts of [{search:'é'.repeat(65)},{search:' '.repeat(129)},{limit:101},{limit:0},{cursor:'x'.repeat(513)},{cursor:'!!'}]) await expect(listSavedStudiesPage(pool,owner,{includeBatched:false,usePrivate:true,...opts})).rejects.toBeInstanceOf(InvalidStudyPage);
 expect(pool.query).not.toHaveBeenCalled();
});
it('includes locally gated batched metadata alongside the legacy owned table',async()=>{
 const pool={query:vi.fn().mockResolvedValue({rows:[]})};await listSavedStudiesPage(pool,owner,{includeBatched:true,usePrivate:false});
 expect(pool.query.mock.calls[0][0]).toContain('from owned_studies');expect(pool.query.mock.calls[0][0]).toContain('from explore_study_private.resumable_studies');
});
it('fails closed if a returned or lookahead ID collides across owned sources',async()=>{
 const pool={query:vi.fn().mockResolvedValue({rows:[sample(2),{...sample(1),collision:true}]})};
 await expect(listSavedStudiesPage(pool,owner,{limit:1,includeBatched:true,usePrivate:true})).rejects.toThrow('ambiguous');
 expect(pool.query.mock.calls[0][0]).toContain('b.owner_issuer=$1 and b.owner_subject=$2');
});
it('uses the default page size, selects only metadata and excludes batched when disabled',async()=>{
 const pool={query:vi.fn().mockResolvedValue({rows:[]})};expect(await listSavedStudiesPage(pool,owner,{includeBatched:false,usePrivate:false})).toEqual({studies:[],nextCursor:null});
 expect(pool.query.mock.calls[0][1].at(-1)).toBe(51);expect(pool.query.mock.calls[0][0]).toContain('from owned_studies');expect(pool.query.mock.calls[0][0]).not.toContain('resumable_study_batches');expect(pool.query.mock.calls[0][0]).not.toContain('resumable_studies');
});
