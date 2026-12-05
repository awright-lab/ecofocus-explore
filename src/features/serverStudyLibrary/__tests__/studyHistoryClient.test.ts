// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionAdapter, SessionIdentity } from '../../sessionAdapter/sessionAdapter';
const owner:SessionIdentity={issuer:'synthetic',subject:'a',revision:'1'};
const adapter:SessionAdapter={getSnapshot:()=>owner,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{},getAccessToken:async()=>'synthetic'};
const id='c7e7e399-2788-40d7-87e6-cf0fd1682222',revision='c7e7e399-2788-40d7-87e6-cf0fd1683333';
beforeEach(()=>{vi.resetModules();window.__EXPLORE_LOCAL_SESSION_ADAPTER__=adapter;});
afterEach(()=>{vi.unstubAllGlobals();delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__;});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER!=='1'||process.env.VITE_SERVER_STUDY_LIBRARY!=='1'||process.env.VITE_RESUMABLE_LOCAL!=='1')('accepts only bounded history metadata for the selected study',async()=>{
 const session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity(owner);
 const api=await import('../serverStudyLibrary');
 const data={studyId:id,status:'available',revisions:[{id:revision,label:'Initial revision',createdAt:'2026-01-01T00:00:00.000Z',rowCount:3}]};
 const spy=vi.fn().mockResolvedValue({ok:true,json:async()=>data});vi.stubGlobal('fetch',spy);
 expect(await api.loadStudyHistory(id)).toEqual(data);expect(spy.mock.calls[0][0]).toContain('history=1');
 spy.mockResolvedValueOnce({ok:true,json:async()=>({...data,rows:[['synthetic']]})});await expect(api.loadStudyHistory(id)).rejects.toThrow('Invalid history response');
 spy.mockResolvedValueOnce({ok:true,json:async()=>({studyId:id,status:'not_recorded',revisions:[]})});expect((await api.loadStudyHistory(id)).status).toBe('not_recorded');
});
