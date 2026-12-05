// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SessionAdapterBoundary } from '../../sessionAdapter/SessionAdapterBoundary';
import type { SessionAdapter, SessionIdentity } from '../../sessionAdapter/sessionAdapter';
import { pendingBatchedFinalize, rememberBatchedFinalize, clearBatchedFinalize } from '../batchedFinalizeRecovery';
const handle='c7e7e399-2788-40d7-87e6-cf0fd1682222';
it('clears on a notified sign-out or account change, but preserves the handle at initial sign-in after reload',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 let current:SessionIdentity|null=null;let notify=()=>{};
 const adapter:SessionAdapter={getSnapshot:()=>current,subscribe:listener=>{notify=listener;return()=>{}},signIn:async()=>{},signOut:async()=>{}};
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try {
  await rememberBatchedFinalize(handle,{issuer:'synthetic',subject:'A',revision:'1'});await act(async()=>root.render(<SessionAdapterBoundary adapter={adapter}><div>content</div></SessionAdapterBoundary>));
  current={issuer:'synthetic',subject:'A',revision:'1'};await act(async()=>notify());expect(pendingBatchedFinalize()).toBe(handle);
  current={issuer:'synthetic',subject:'B',revision:'2'};await act(async()=>notify());expect(pendingBatchedFinalize()).toBeNull();
  await rememberBatchedFinalize(handle,{issuer:'synthetic',subject:'B',revision:'2'});current=null;await act(async()=>notify());expect(pendingBatchedFinalize()).toBeNull();
 } finally {act(()=>root.unmount());host.remove();clearBatchedFinalize();vi.restoreAllMocks();}
});
it('gates a reloaded library until the salted owner binding is verified',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 const a={issuer:'synthetic',subject:'A',revision:'1'},b={...a,subject:'B'};
 const host=document.createElement('div');document.body.append(host);
 const Reader=()=> <div data-testid="library">{pendingBatchedFinalize() ?? 'no handle'}</div>;
 const show=async(owner:SessionIdentity)=>{
  const adapter:SessionAdapter={getSnapshot:()=>owner,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{}};
  const root=createRoot(host);await act(async()=>{root.render(<SessionAdapterBoundary adapter={adapter}><Reader/></SessionAdapterBoundary>);await new Promise(resolve=>setTimeout(resolve,10));});return root;
 };
 try {
  await rememberBatchedFinalize(handle,a);let root=await show({...a,revision:'2'});
  await vi.waitFor(()=>expect(host.querySelector('[data-testid="library"]')?.textContent).toBe(handle));act(()=>root.unmount());
  root=await show(b);await vi.waitFor(()=>expect(host.querySelector('[data-testid="library"]')?.textContent).toBe('no handle'));expect(pendingBatchedFinalize()).toBeNull();act(()=>root.unmount());
 } finally {host.remove();clearBatchedFinalize();}
});
