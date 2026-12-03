// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const id='c7e7e399-2788-40d7-87e6-cf0fd1682222';
const owner={issuer:'synthetic',subject:'owner-a',revision:'one'};
beforeEach(()=>{sessionStorage.clear();vi.useFakeTimers();vi.setSystemTime(new Date('2026-01-01'));});
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();sessionStorage.clear();});
it('retains only a bounded opaque key, preserves its expiry, and clears on owner switch or expiry',async()=>{
 const r=await import('../pendingBatchedCopy');await r.rememberBatchedCopy(id,owner);
 const stored=sessionStorage.getItem('ecofocus:pending-batched-copy')!;
 expect(stored).toMatch(/^\d{13}:[0-9a-f-]{36}:[0-9a-f]{32}:[0-9a-f]{64}$/i);expect(stored).not.toContain('owner-a');
 vi.advanceTimersByTime(1000);await r.rememberBatchedCopy(id,owner);expect(sessionStorage.getItem('ecofocus:pending-batched-copy')).toBe(stored);
 await r.verifyBatchedCopyOwner({...owner,revision:'new'});expect(r.pendingBatchedCopy()).toBe(id);
 await r.verifyBatchedCopyOwner({...owner,subject:'owner-b'});expect(r.pendingBatchedCopy()).toBeNull();
 await r.rememberBatchedCopy(id,owner);vi.advanceTimersByTime(15*60*1000);expect(sessionStorage.getItem('ecofocus:pending-batched-copy')).toBeNull();expect(r.hasExpiredBatchedCopyNotice()).toBe(true);expect(r.pendingBatchedCopy()).toBeNull();
});
it('refuses a different operation and fails closed if storage cannot be written',async()=>{
 const r=await import('../pendingBatchedCopy');await r.rememberBatchedCopy(id,owner);
 await expect(r.rememberBatchedCopy('c7e7e399-2788-40d7-87e6-cf0fd1683333',owner)).rejects.toThrow('previous pending copy');
 r.clearBatchedCopy();vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('storage disabled');});
 await expect(r.rememberBatchedCopy(id,owner)).rejects.toThrow('copy was not sent');
 expect(r.pendingBatchedCopy()).toBeNull();
});
it('never overwrites another operation racing while owner binding is computed',async()=>{
 const r=await import('../pendingBatchedCopy'),other='c7e7e399-2788-40d7-87e6-cf0fd1683333';
 const outcomes=await Promise.allSettled([r.rememberBatchedCopy(id,owner),r.rememberBatchedCopy(other,owner)]);
 expect(outcomes.filter(x=>x.status==='fulfilled')).toHaveLength(1);
 expect(outcomes.filter(x=>x.status==='rejected')).toHaveLength(1);
 expect([id,other]).toContain(r.pendingBatchedCopy());
});
