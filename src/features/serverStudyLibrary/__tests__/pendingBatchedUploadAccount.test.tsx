// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SessionAdapterBoundary } from '../../sessionAdapter/SessionAdapterBoundary';
import type { SessionAdapter, SessionIdentity } from '../../sessionAdapter/sessionAdapter';
import { clearBatchedUpload, pendingBatchedUpload, rememberBatchedUpload } from '../pendingBatchedUpload';
const id='c7e7e399-2788-40d7-87e6-cf0fd1682222',a={issuer:'synthetic',subject:'a',revision:'1'}, b={...a,subject:'b'};
it('gates reload to matching owner and clears upload state on switched identity or sign-out',async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 let current:SessionIdentity|null=a,notify=()=>{};
 const adapter:SessionAdapter={getSnapshot:()=>current,subscribe:listener=>{notify=listener;return()=>{}},signIn:async()=>{},signOut:async()=>{}};
 const host=document.createElement('div');document.body.append(host);let root=createRoot(host);
 const Reader=()=> <div data-testid="pending">{pendingBatchedUpload()??'none'}</div>;
 try {
  await rememberBatchedUpload(id,a);await act(async()=>root.render(<SessionAdapterBoundary adapter={adapter}><Reader/></SessionAdapterBoundary>));await vi.waitFor(()=>expect(host.querySelector('[data-testid="pending"]')?.textContent).toBe(id));
  current=b;await act(async()=>notify());expect(pendingBatchedUpload()).toBeNull();act(()=>root.unmount());
  await rememberBatchedUpload(id,a);root=createRoot(host);await act(async()=>root.render(<SessionAdapterBoundary adapter={adapter}><Reader/></SessionAdapterBoundary>));await vi.waitFor(()=>expect(host.querySelector('[data-testid="pending"]')?.textContent).toBe('none'));expect(pendingBatchedUpload()).toBeNull();
  await rememberBatchedUpload(id,b);current=null;await act(async()=>notify());expect(pendingBatchedUpload()).toBeNull();
 } finally {act(()=>root.unmount());host.remove();clearBatchedUpload();}
});
