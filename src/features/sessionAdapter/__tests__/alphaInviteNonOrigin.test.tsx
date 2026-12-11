// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://another-site.example/"}
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {SessionAdapterBoundary} from '../SessionAdapterBoundary';
it('hides code acceptance outside the exact alpha origin, even if the adapter offers it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const element = document.createElement('div'); document.body.append(element); const root = createRoot(element);
  const adapter = {getSnapshot:()=>null,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{},acceptInviteWithCode:vi.fn()};
  try {
    await act(async()=>root.render(<SessionAdapterBoundary adapter={adapter}>Study</SessionAdapterBoundary>));
    expect(element.textContent).not.toContain('Accept invite with a code');
    expect(adapter.acceptInviteWithCode).not.toHaveBeenCalled();
  } finally { await act(async()=>root.unmount()); element.remove(); vi.unstubAllGlobals(); }
});
