// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StudyLibraryDiscovery } from '../StudyLibraryDiscovery';
let host:HTMLDivElement, root:Root;
const open=vi.fn(), loadPage=vi.fn();
async function edit(value:string) {const input=host.querySelector<HTMLInputElement>('input')!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
async function click(text:string){const target=[...host.querySelectorAll('button')].find(b=>b.textContent===text)!;expect(target).toBeDefined();await act(async()=>target.click());}
const flush=async()=>act(async()=>{await Promise.resolve();});
beforeEach(async()=>{(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);loadPage.mockResolvedValue({studies:[{id:'a',title:'Apple Study'}],nextCursor:'cursor-one'});await act(async()=>root.render(<StudyLibraryDiscovery loadPage={loadPage} onOpen={open} refresh={0}/>));await flush();});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.resetAllMocks();});
it('loads bounded pages only when requested and searches explicitly',async()=>{
 expect(loadPage).toHaveBeenCalledExactlyOnceWith('',null);expect(host.textContent).toContain('Showing 1 study; more results are available.');
 loadPage.mockResolvedValueOnce({studies:[{id:'b',title:'Banana'}],nextCursor:null});await click('Load more');expect(loadPage).toHaveBeenLastCalledWith('','cursor-one');expect(host.textContent).toContain('Showing 2 studies.');
 await click('Open Banana');expect(open).toHaveBeenCalledExactlyOnceWith('b');
 await edit('needle');expect(host.textContent).toContain('Press Search');expect(host.querySelectorAll('article')).toHaveLength(0);
 loadPage.mockResolvedValueOnce({studies:[],nextCursor:null});await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await flush();expect(loadPage).toHaveBeenLastCalledWith('needle',null);expect(host.textContent).toContain('No saved studies match this search.');
 loadPage.mockResolvedValueOnce({studies:[{id:'a',title:'Apple Study'}],nextCursor:null});await click('Clear search');expect(loadPage).toHaveBeenLastCalledWith('',null);expect(host.querySelector('input')!.value).toBe('');
});
it('ignores stale responses after typing, submitting a new query, and refresh',async()=>{
 let release!:(page:{studies:{id:string;title:string}[];nextCursor:null})=>void;loadPage.mockImplementationOnce(()=>new Promise(done=>{release=done;}));await click('Load more');await edit('new');
 await act(async()=>release({studies:[{id:'stale',title:'Stale'}],nextCursor:null}));expect(host.textContent).not.toContain('Stale');
 loadPage.mockResolvedValueOnce({studies:[{id:'n',title:'New'}],nextCursor:null});await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await flush();expect(host.textContent).toContain('Open New');
 loadPage.mockResolvedValueOnce({studies:[],nextCursor:null});await act(async()=>root.render(<StudyLibraryDiscovery loadPage={loadPage} onOpen={open} refresh={1}/>));await flush();expect(host.textContent).toContain('No saved studies for this account.');expect(host.querySelector('input')!.value).toBe('');
});
it('offers retry after initial and subsequent page errors',async()=>{
 loadPage.mockRejectedValueOnce(new Error('Synthetic page failure'));await click('Load more');expect(host.querySelector('[role="alert"]')?.textContent).toContain('Synthetic page failure');expect(host.textContent).toContain('Open Apple Study');
 loadPage.mockResolvedValueOnce({studies:[{id:'b',title:'Banana'}],nextCursor:null});await click('Try again');expect(loadPage).toHaveBeenLastCalledWith('','cursor-one');expect(host.textContent).toContain('Open Banana');
});
it('rejects a search exceeding the UTF-8 byte limit without a request',async()=>{
 await edit('é'.repeat(65));await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await flush();
 expect(host.querySelector('[role="alert"]')?.textContent).toContain('at most 128 UTF-8 bytes');expect(loadPage).toHaveBeenCalledTimes(1);
});
it('ignores a delayed page after the account view refreshes',async()=>{
 let release!:(page:{studies:{id:string;title:string}[];nextCursor:null})=>void;
 loadPage.mockImplementationOnce(()=>new Promise(done=>{release=done;}));await click('Load more');
 loadPage.mockResolvedValueOnce({studies:[{id:'b',title:'Other account'}],nextCursor:null});await act(async()=>root.render(<StudyLibraryDiscovery loadPage={loadPage} onOpen={open} refresh="account-b"/>));await flush();
 await act(async()=>release({studies:[{id:'a-old',title:'Old account'}],nextCursor:null}));expect(host.textContent).toContain('Open Other account');expect(host.textContent).not.toContain('Old account');
});
it('does not duplicate a study that moves across a cursor between page requests',async()=>{
 loadPage.mockResolvedValueOnce({studies:[{id:'a',title:'Apple Study'},{id:'b',title:'Banana'}],nextCursor:null});
 await click('Load more');expect(host.querySelectorAll('article')).toHaveLength(2);expect(host.textContent).toContain('Showing 2 studies.');
});
