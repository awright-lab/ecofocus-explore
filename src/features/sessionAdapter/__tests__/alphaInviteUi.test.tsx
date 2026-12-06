// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://ecofocus-study-alpha.netlify.app/"}
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionAdapterBoundary } from '../SessionAdapterBoundary';

const identity = { issuer:'https://abcdefghijklmnopqrst.supabase.co/auth/v1', subject:'11111111-1111-4111-8111-111111111111', revision:'synthetic' };
let element: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const adapter = (signedIn = false) => ({ getSnapshot: () => signedIn ? identity : null, subscribe: () => () => {}, signIn: vi.fn(async () => {}), signOut: vi.fn(async () => {}), signInWithPassword: vi.fn(async (_email:string,_password:string) => {}), acceptInviteWithCode: vi.fn(async (_email:string,_code:string) => {}), setPassword: vi.fn(async (_password:string) => {}) });
const click = async (text: string) => { const button = [...element.querySelectorAll('button')].find(b => b.textContent === text); if (!button) throw Error(`Missing ${text}`); await act(async () => { button.click(); }); };
const input = async (label: string, value: string) => { const field = [...element.querySelectorAll('label')].find(l => l.textContent?.startsWith(label))?.querySelector('input'); if (!field) throw Error(`Missing ${label}`); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', {bubbles:true})); }); };
const submit = async (label: string) => { const field = [...element.querySelectorAll('label')].find(l => l.textContent?.startsWith(label))?.querySelector('input'); if (!field?.form) throw Error(`Missing form for ${label}`); await act(async () => { field.form!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); }); };
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); element = document.createElement('div'); document.body.append(element); root = createRoot(element); });
afterEach(async () => { await act(async () => root.unmount()); element.remove(); vi.unstubAllGlobals(); });
describe('alpha invitation screen with a synthetic adapter', () => {
  it('submits first-time code through the adapter and clears it', async () => {
    const service = adapter(); await act(async () => root.render(<SessionAdapterBoundary adapter={service}><span>Study</span></SessionAdapterBoundary>));
    await click('Accept invite with a code'); await input('Invite email','synthetic@example.test'); await input('Invitation code','123456'); await submit('Invitation code');
    expect(service.acceptInviteWithCode).toHaveBeenCalledWith('synthetic@example.test','123456');
    expect((element.querySelector('input[autocomplete="one-time-code"]') as HTMLInputElement).value).toBe('');
  });
  it.each(['invalid','expired','reused'])('clears a %s code and shows a generic error', async (reason) => {
    const service = adapter(); service.acceptInviteWithCode.mockRejectedValueOnce(new Error(reason)); await act(async () => root.render(<SessionAdapterBoundary adapter={service}><span>Study</span></SessionAdapterBoundary>));
    await click('Accept invite with a code'); await input('Invite email','synthetic@example.test'); await input('Invitation code','123456'); await submit('Invitation code');
    expect(element.querySelector('[role=alert]')?.textContent).toContain('Invitation could not be accepted');
    expect((element.querySelector('input[autocomplete="one-time-code"]') as HTMLInputElement).value).toBe('');
    expect(element.textContent).not.toContain(reason);
  });
  it('saves a password for a signed-in account', async () => {
    const service = adapter(true); await act(async () => root.render(<SessionAdapterBoundary adapter={service}><span>Study</span></SessionAdapterBoundary>));
    await input('Set or change password','synthetic-password'); await submit('Set or change password');
    expect(service.setPassword).toHaveBeenCalledWith('synthetic-password'); expect(element.textContent).toContain('Password saved');
  });
  it('offers repeat password sign-in', async () => {
    const service = adapter(); await act(async () => root.render(<SessionAdapterBoundary adapter={service}><span>Study</span></SessionAdapterBoundary>));
    await input('Email','synthetic@example.test'); await input('Password','synthetic-password'); await submit('Password');
    expect(service.signInWithPassword).toHaveBeenCalledWith('synthetic@example.test','synthetic-password');
  });
});
