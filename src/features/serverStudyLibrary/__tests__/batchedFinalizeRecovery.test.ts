// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionAdapter, SessionIdentity } from '../../sessionAdapter/sessionAdapter';
const handle='c7e7e399-2788-40d7-87e6-cf0fd1682222', study='c7e7e399-2788-40d7-87e6-cf0fd1683333';
let identity:SessionIdentity|null;
const adapter:SessionAdapter={getSnapshot:()=>identity,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{},getAccessToken:async()=>'synthetic-token'};
beforeEach(()=>{sessionStorage.clear();vi.resetModules();vi.useFakeTimers();vi.setSystemTime(new Date('2026-01-01'));identity={issuer:'synthetic',subject:'A',revision:'1'};window.__EXPLORE_LOCAL_SESSION_ADAPTER__=adapter;});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();sessionStorage.clear();delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__;});
it('stores one expiring opaque handle without filename, identity, data, or credentials',async()=>{
 const r=await import('../batchedFinalizeRecovery');await r.rememberBatchedFinalize(handle,identity!);
 const before=sessionStorage.getItem('ecofocus:pending-batched-finalize:')!;
 expect(before).toMatch(/^\d{13}:c7e7e399-2788-40d7-87e6-cf0fd1682222:[0-9a-f]{32}:[0-9a-f]{64}$/);expect(sessionStorage.length).toBe(1);
 vi.advanceTimersByTime(1000);await r.rememberBatchedFinalize(handle,identity!);expect(sessionStorage.getItem('ecofocus:pending-batched-finalize:')).toBe(before);
 await expect(r.rememberBatchedFinalize(study,identity!)).rejects.toThrow('previous pending save');
 vi.advanceTimersByTime(15*60*1000);expect(r.pendingBatchedFinalize()).toBeNull();expect(sessionStorage.length).toBe(0);
});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER !== '1' || process.env.VITE_SERVER_STUDY_LIBRARY !== '1' || process.env.VITE_RESUMABLE_LOCAL !== '1')('after reload performs only a deliberate lookup, preserving unfinished upload and clearing a confirmed one',async()=>{
 const session=await import('../../sessionAdapter/sessionAdapter'); session.bindIdentity(identity);
 const r=await import('../batchedFinalizeRecovery'); await r.rememberBatchedFinalize(handle,identity!);const uploads=await import('../pendingBatchedUpload');await uploads.rememberBatchedUpload(handle,identity!);
 vi.resetModules();const afterReload=await import('../batchedFinalizeRecovery');const service=await import('../serverStudyLibrary');const afterReloadUploads=await import('../pendingBatchedUpload');const freshSession=await import('../../sessionAdapter/sessionAdapter');freshSession.bindIdentity(identity);
 const fetchSpy=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({id:null})}).mockResolvedValueOnce({ok:true,json:async()=>({id:study})});vi.stubGlobal('fetch',fetchSpy);
 expect(afterReload.pendingBatchedFinalize()).toBe(handle);expect(fetchSpy).not.toHaveBeenCalled();
 expect(await service.recoverBatchedFinalize()).toBeNull();expect(afterReload.pendingBatchedFinalize()).toBe(handle);expect(afterReloadUploads.pendingBatchedUpload()).toBe(handle);
 expect(await service.recoverBatchedFinalize()).toBe(study);expect(afterReload.pendingBatchedFinalize()).toBeNull();expect(afterReloadUploads.pendingBatchedUpload()).toBeNull();
 expect(fetchSpy.mock.calls.map(call=>JSON.parse(call[1].body))).toEqual([{action:'recover',id:handle},{action:'recover',id:handle}]);
});
it('uses a random salted binding to clear a different owner after reload while preserving the same owner across revisions',async()=>{
 const r=await import('../batchedFinalizeRecovery');await r.rememberBatchedFinalize(handle,identity!);
 const stored=sessionStorage.getItem('ecofocus:pending-batched-finalize:')!;
 expect(stored).not.toContain('synthetic');expect(stored).not.toContain('A');
 vi.resetModules();const afterReload=await import('../batchedFinalizeRecovery');
 await afterReload.verifyBatchedFinalizeOwner({...identity!,revision:'new-login'});expect(afterReload.pendingBatchedFinalize()).toBe(handle);
 await afterReload.verifyBatchedFinalizeOwner({...identity!,subject:'B'});expect(afterReload.pendingBatchedFinalize()).toBeNull();
});
