// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CrossTabPanel, type CrossTabSummary } from '../CrossTabPanel';

let host: HTMLDivElement, root: Root;
const load = vi.fn();
const data: CrossTabSummary = {id:'synthetic',rowColumn:0,columnColumn:1,total:5,valid:4,missing:1,crosstab:{status:'available',rows:['A','B'],columns:['X','Y'],counts:[[1,2],[0,1]]}};
const flush = () => act(async () => { await Promise.resolve(); });
async function choose(index:number, value:string) { await act(async () => {const el=host.querySelectorAll('select')[index]; el.value=value; el.dispatchEvent(new Event('change',{bubbles:true}));}); }
async function calculate() { await act(async () => {host.querySelector('button')!.click();}); await flush(); }
beforeEach(async()=>{(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true; host=document.createElement('div'); document.body.append(host);root=createRoot(host);load.mockResolvedValue(data); await act(async()=>root.render(<CrossTabPanel studyId="synthetic" headers={['Repeated','Repeated','']} total={5} load={load}/>));});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.resetAllMocks();});
it('shows exact pair counts and the full-study valid-pair denominator with accessible headings',async()=>{
 expect([...host.querySelectorAll('select')[0].options].map(o=>o.textContent)).toEqual(['Select a column','Column 1: Repeated','Column 2: Repeated','Column 3: (blank header)']);
 await choose(0,'1');await choose(1,'2');await calculate();
 expect(load).toHaveBeenCalledWith('synthetic',0,1,5);
 expect(host.textContent).toContain('Valid-pair denominator: 4 · Missing pairs: 1 · Total rows: 5');
 const table=host.querySelector('table')!;expect(table.getAttribute('aria-label')).toBe('Full-study cross-tab counts');expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(3);expect(table.querySelectorAll('th[scope="row"]')).toHaveLength(2);expect([...table.querySelectorAll('td')].map(cell=>cell.textContent)).toEqual(['1','2','0','1']);
 expect(host.querySelector('[aria-label="Scrollable full-study cross-tab"]')?.getAttribute('tabindex')).toBe('0');
});
it('clears old data immediately, prohibits identical columns, and ignores a late response',async()=>{
 let release!: (x:CrossTabSummary)=>void;load.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
 await choose(0,'1');await choose(1,'2');await act(async()=>host.querySelector('button')!.click());
 expect(host.textContent).toContain('Calculating full-study cross-tab');await choose(1,'1');expect(host.textContent).toContain('Choose two different columns');expect(host.querySelector('button')!.disabled).toBe(true);
 await act(async()=>release(data));expect(host.querySelector('table')).toBeNull();expect(host.textContent).not.toContain('Valid-pair denominator');
});
it('shows unavailable and zero valid pairs without a false table',async()=>{
 await choose(0,'1');await choose(1,'2');
 load.mockResolvedValueOnce({...data,crosstab:{status:'unavailable',reason:'category_limit'}});await calculate();expect(host.textContent).toContain('Cross-tab unavailable');expect(host.querySelector('table')).toBeNull();
 load.mockResolvedValueOnce({...data,valid:0,missing:5,crosstab:{status:'available',rows:[],columns:[],counts:[]}});await calculate();expect(host.textContent).toContain('No valid pairs');expect(host.querySelector('table')).toBeNull();
});
it('resets on study change and does not render old late results',async()=>{
 let release!: (x:CrossTabSummary)=>void;load.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));await choose(0,'1');await choose(1,'2');await act(async()=>host.querySelector('button')!.click());
 await act(async()=>root.render(<CrossTabPanel studyId="other" headers={['A','B']} total={3} load={load}/>));await act(async()=>release(data));
 expect(host.querySelector('table')).toBeNull();expect(host.querySelectorAll('select')[0].value).toBe('');
});
