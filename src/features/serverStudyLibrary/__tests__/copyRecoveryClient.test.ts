// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionIdentity, SessionAdapter } from '../../sessionAdapter/sessionAdapter';
const owner:SessionIdentity={issuer:'synthetic',subject:'a',revision:'1'};
const key='c7e7e399-2788-40d7-87e6-cf0fd1682222',source='c7e7e399-2788-40d7-87e6-cf0fd1683333',copy='c7e7e399-2788-40d7-87e6-cf0fd1684444';
const adapter:SessionAdapter={getSnapshot:()=>owner,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{},getAccessToken:async()=>'synthetic-token'};
beforeEach(()=>{sessionStorage.clear();vi.resetModules();window.__EXPLORE_LOCAL_SESSION_ADAPTER__=adapter;});
afterEach(()=>{sessionStorage.clear();vi.unstubAllGlobals();delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__;});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER!=='1'||process.env.VITE_SERVER_STUDY_LIBRARY!=='1'||process.env.VITE_RESUMABLE_LOCAL!=='1')('retains an uncertain operation and checks it read-only until confirmed',async()=>{
 const session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity(owner);
 const api=await import('../serverStudyLibrary');const pending=await import('../pendingBatchedCopy');
 const fetchSpy=vi.fn().mockResolvedValueOnce({ok:false,status:503,json:async()=>({error:'Synthetic lost reply'})}).mockResolvedValueOnce({ok:true,json:async()=>({id:null})}).mockResolvedValueOnce({ok:true,json:async()=>({id:copy})});vi.stubGlobal('fetch',fetchSpy);
 await expect(api.restoreBatchedCopy(source,'Synthetic',key)).rejects.toThrow('Synthetic lost reply');expect(pending.pendingBatchedCopy()).toBe(key);
 expect(await api.checkBatchedCopy()).toBeNull();expect(pending.pendingBatchedCopy()).toBe(key);
 expect(await api.checkBatchedCopy()).toBe(copy);expect(pending.pendingBatchedCopy()).toBeNull();
 expect(fetchSpy.mock.calls.map(c=>c[1].method)).toEqual(['POST','GET','GET']);expect(fetchSpy.mock.calls[1][0]).toContain('copyRecovery=');
});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER!=='1'||process.env.VITE_SERVER_STUDY_LIBRARY!=='1'||process.env.VITE_RESUMABLE_LOCAL!=='1')('ignores a receipt when the pending handle was cleared before the response',async()=>{
 const session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity(owner);
 const pending=await import('../pendingBatchedCopy');await pending.rememberBatchedCopy(key,owner);
 const api=await import('../serverStudyLibrary');let release!:(response:unknown)=>void;
 const fetchSpy=vi.fn(()=>new Promise(resolve=>{release=resolve;}));vi.stubGlobal('fetch',fetchSpy);
 const result=api.checkBatchedCopy();await vi.waitFor(()=>expect(fetchSpy).toHaveBeenCalledOnce());pending.clearBatchedCopy(key);
 release({ok:true,json:async()=>({id:copy})});await expect(result).rejects.toThrow('expired or changed');
});
