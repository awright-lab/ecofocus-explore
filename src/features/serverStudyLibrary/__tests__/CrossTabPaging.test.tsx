// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ServerStudyLibrary } from '../ServerStudyLibrary';

const api=vi.hoisted(()=>({listServerStudies:vi.fn(),openServerStudy:vi.fn(),crossTabServerStudy:vi.fn(),summarizeServerStudy:vi.fn()}));
vi.mock('../serverStudyLibrary',()=>({...api,listServerStudiesPage:async()=>({studies:await api.listServerStudies(),nextCursor:null}),restoreBatchedCopy:vi.fn(),loadStudyHistory:vi.fn(),isPagedStudy:(study:{kind?:string})=>study.kind==='paged'}));
vi.mock('../pendingSaveRecovery',()=>({pendingSaveHandles:()=>[],hasExpiredRecoveryNotice:()=>false,forgetPendingSave:vi.fn()}));
vi.mock('../batchedFinalizeRecovery',()=>({pendingBatchedFinalize:()=>null}));
let host:HTMLDivElement,root:Root;
const flush=async()=>act(async()=>{await Promise.resolve();});
const button=(text:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===text)!;
const click=async(text:string)=>{await act(async()=>button(text).click());await flush();};
const select=async(index:number,value:string)=>{const el=host.querySelectorAll<HTMLSelectElement>('[aria-label="Full-study cross-tab"] select')[index];await act(async()=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));});};
const study=(id:string,page:number)=>({kind:'paged',id,title:id,rowCount:2,headers:['A','B','C'],page,pageCount:2,start:page,rows:[[String(page),'x','y']]});
const summary=(id:string)=>({id,rowColumn:0,columnColumn:1,total:2,valid:2,missing:0,crosstab:{status:'available',rows:['a'],columns:['b'],counts:[[2]]}});
beforeEach(async()=>{
 (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 api.listServerStudies.mockResolvedValue([{id:'one',title:'one'},{id:'two',title:'two'}]);
 api.openServerStudy.mockImplementation(async(id,page=0)=>study(id,page));
 api.crossTabServerStudy.mockImplementation(async(id)=>summary(id));
 await act(async()=>root.render(<ServerStudyLibrary refresh={0}/>));await flush();await click('Open one');
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.resetAllMocks();});
it('keeps selection and result across pages without another summary request, then clears on column change',async()=>{
 await select(0,'1');await select(1,'2');await click('Calculate cross-tab');
 expect(host.querySelector('[aria-label="Full-study cross-tab counts"]')?.textContent).toContain('2');
 await click('Next page');expect(host.textContent).toContain('Page 2 of 2');expect(document.activeElement?.textContent).toContain('Page 2 of 2');
 expect([...host.querySelectorAll<HTMLSelectElement>('[aria-label="Full-study cross-tab"] select')].map(el=>el.value)).toEqual(['1','2']);
 expect(host.querySelector('[aria-label="Full-study cross-tab counts"]')).not.toBeNull();expect(api.crossTabServerStudy).toHaveBeenCalledTimes(1);
 await click('Previous page');expect(host.textContent).toContain('Page 1 of 2');expect(api.crossTabServerStudy).toHaveBeenCalledTimes(1);
 await select(1,'3');expect(host.querySelector('[aria-label="Full-study cross-tab counts"]')).toBeNull();
});
it('clears old state and ignores a pending old study result on study switch',async()=>{
 let release!:(v:ReturnType<typeof summary>)=>void;api.crossTabServerStudy.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
 await select(0,'1');await select(1,'2');await click('Calculate cross-tab');
 await click('Open two');await act(async()=>release(summary('one')));await flush();
 expect(host.querySelector('[aria-label="Full-study cross-tab counts"]')).toBeNull();
 expect([...host.querySelectorAll<HTMLSelectElement>('[aria-label="Full-study cross-tab"] select')].map(el=>el.value)).toEqual(['','']);
});
it('drops the old view when a page request fails',async()=>{
 await select(0,'1');await select(1,'2');await click('Calculate cross-tab');
 api.openServerStudy.mockRejectedValueOnce(new Error('Synthetic page failure'));
 await click('Next page');expect(host.textContent).toContain('Synthetic page failure');expect(host.querySelector('[aria-label="Full-study cross-tab"]')).toBeNull();
});

it('keeps the result during a pending page and prevents duplicate paging',async()=>{
 await select(0,'1');await select(1,'2');await click('Calculate cross-tab');
 let release!:(v:ReturnType<typeof study>)=>void;api.openServerStudy.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
 await click('Next page');expect(button('Next page').disabled).toBe(true);
 expect(host.querySelector('[aria-label="Full-study cross-tab counts"]')).not.toBeNull();
 await act(async()=>release(study('one',1)));await flush();expect(host.textContent).toContain('Page 2 of 2');expect(api.crossTabServerStudy).toHaveBeenCalledTimes(1);
});
