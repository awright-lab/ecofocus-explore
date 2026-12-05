// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RestoreBatchedCopy } from '../RestoreBatchedCopy';
let host:HTMLDivElement,root:Root;
const copy=vi.fn(), onCopied=vi.fn();
async function button(name:string) {const b=[...host.querySelectorAll('button')].find(x=>x.textContent===name);expect(b).toBeDefined();await act(async()=>b!.click());}
async function name(value:string){const input=host.querySelector('input')!; await act(async()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
beforeEach(async()=>{(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);copy.mockResolvedValue({id:'copy-id'});await act(async()=>root.render(<RestoreBatchedCopy studyId="study-a" studyTitle="Synthetic" copy={copy} onCopied={onCopied}/>));});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.resetAllMocks();});
it('requires a named explicit confirmation, and starts a fresh operation for each intentional copy',async()=>{
 expect(copy).not.toHaveBeenCalled();await button('Restore as copy');expect(host.textContent).toContain('The original remains unchanged');await name('  First copy  ');expect(copy).not.toHaveBeenCalled();await button('Create restored copy');
 expect(copy).toHaveBeenCalledOnce();expect(copy.mock.calls[0][0]).toBe('study-a');expect(copy.mock.calls[0][1]).toBe('First copy');expect(copy.mock.calls[0][2]).toMatch(/^[0-9a-f-]{36}$/i);expect(onCopied).toHaveBeenCalledWith('copy-id');expect(host.textContent).toContain('Restored copy created.');
 await button('Restore as copy');await button('Create restored copy');expect(copy).toHaveBeenCalledTimes(2);expect(copy.mock.calls[1][2]).not.toBe(copy.mock.calls[0][2]);
});
it('retries an uncertain result with the identical key and locked title',async()=>{
 copy.mockRejectedValueOnce(new Error('Synthetic acknowledgement loss'));await button('Restore as copy');await name('Chosen');await button('Create restored copy');
 expect(host.textContent).toContain('Synthetic acknowledgement loss');expect(host.textContent).toContain('may already exist');expect(host.querySelector('input')).toBeNull();await button('Retry same copy');expect(copy).toHaveBeenCalledTimes(2);expect(copy.mock.calls[1]).toEqual(copy.mock.calls[0]);expect(host.textContent).toContain('Restored copy created.');
});
it('rejects blank names, and ignores a late copy response after the study changes',async()=>{
 await button('Restore as copy');await name('   ');await button('Create restored copy');expect(copy).not.toHaveBeenCalled();expect(host.textContent).toContain('Enter a name');await name('Ready');let release!:(x:{id:string})=>void;copy.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));await button('Create restored copy');
 await act(async()=>root.render(<RestoreBatchedCopy studyId="study-b" studyTitle="Other" copy={copy} onCopied={onCopied}/>));await act(async()=>release({id:'old-copy'}));expect(onCopied).not.toHaveBeenCalled();expect(host.textContent).not.toContain('Restored copy created.');expect(host.textContent).toContain('Restore as copy');
});
it('ignores completion after unmount',async()=>{
 let release!:(x:{id:string})=>void;copy.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));await button('Restore as copy');await button('Create restored copy');await act(async()=>root.render(<div>Signed out</div>));await act(async()=>release({id:'old-copy'}));expect(onCopied).not.toHaveBeenCalled();expect(host.textContent).toBe('Signed out');
});
