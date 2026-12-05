// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect,it,vi } from 'vitest';
import { SessionAdapterBoundary } from '../../sessionAdapter/SessionAdapterBoundary';
import type { SessionAdapter,SessionIdentity } from '../../sessionAdapter/sessionAdapter';
import { clearBatchedCopy,pendingBatchedCopy,rememberBatchedCopy } from '../pendingBatchedCopy';
const key='c7e7e399-2788-40d7-87e6-cf0fd1682222',a={issuer:'synthetic',subject:'a',revision:'1'},b={...a,subject:'b'};
it('gates children on reload owner verification and clears on account change and sign-out',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 let current:SessionIdentity|null=a,notify=()=>{};
 const adapter:SessionAdapter={getSnapshot:()=>current,subscribe:listener=>{notify=listener;return()=>{}},signIn:async()=>{},signOut:async()=>{}};
 const host=document.createElement('div');document.body.append(host);let root=createRoot(host);
 const Reader=()=> <div data-testid="pending">{pendingBatchedCopy()??'none'}</div>;
 try {
  await rememberBatchedCopy(key,a);await act(async()=>root.render(<SessionAdapterBoundary adapter={adapter}><Reader/></SessionAdapterBoundary>));await vi.waitFor(()=>expect(host.querySelector('[data-testid="pending"]')?.textContent).toBe(key));
  current=b;await act(async()=>notify());expect(pendingBatchedCopy()).toBeNull();act(()=>root.unmount());
  await rememberBatchedCopy(key,a);root=createRoot(host);await act(async()=>root.render(<SessionAdapterBoundary adapter={adapter}><Reader/></SessionAdapterBoundary>));await vi.waitFor(()=>expect(host.querySelector('[data-testid="pending"]')?.textContent).toBe('none'));expect(pendingBatchedCopy()).toBeNull();
  await rememberBatchedCopy(key,b);current=null;await act(async()=>notify());expect(pendingBatchedCopy()).toBeNull();
 } finally {act(()=>root.unmount());host.remove();clearBatchedCopy();}
});
