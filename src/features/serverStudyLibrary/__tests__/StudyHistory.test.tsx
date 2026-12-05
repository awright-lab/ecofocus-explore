// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StudyHistory, type StudyHistoryResult } from '../StudyHistory';
let host:HTMLDivElement,root:Root;
const loadHistory=vi.fn();
const initial:StudyHistoryResult={studyId:'a',status:'available',revisions:[{id:'revision-a',label:'Initial revision',createdAt:'2026-12-03T12:34:56.000Z',rowCount:1607}]};
async function click(name:string){const button=[...host.querySelectorAll('button')].find(b=>b.textContent===name);expect(button).toBeDefined();await act(async()=>button!.click());}
beforeEach(async()=>{(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);loadHistory.mockResolvedValue(initial);await act(async()=>root.render(<StudyHistory studyId="a" loadHistory={loadHistory}/>));});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.resetAllMocks();});
it('requests metadata only after explicit action and shows an accessible revision table',async()=>{
 expect(loadHistory).not.toHaveBeenCalled();await click('Show history');expect(loadHistory).toHaveBeenCalledExactlyOnceWith('a');
 const table=host.querySelector<HTMLTableElement>('[aria-label="Study history revisions"]')!;expect(table).toBeTruthy();expect(table.textContent).toContain('Initial revision');expect(table.textContent).toContain('1,607');expect(table.querySelector('time')?.getAttribute('datetime')).toBe(initial.revisions[0].createdAt);expect(table.querySelector('th[scope="row"]')?.textContent).toBe('Initial revision');
 await click('Hide history');expect(host.querySelector('table')).toBeNull();
});
it('shows an honest not-recorded state for an earlier study',async()=>{
 loadHistory.mockResolvedValueOnce({studyId:'a',status:'not_recorded',revisions:[]});await click('Show history');expect(host.textContent).toContain('History was not recorded for this study.');expect(host.querySelector('table')).toBeNull();
});
it('offers an error and explicit retry',async()=>{
 loadHistory.mockRejectedValueOnce(new Error('Synthetic history unavailable'));await click('Show history');expect(host.querySelector('[role="alert"]')?.textContent).toContain('Synthetic history unavailable');await click('Retry history');expect(host.querySelector('[aria-label="Study history revisions"]')).toBeTruthy();
});
it('ignores delayed results after the study changes or the view is hidden',async()=>{
 let release!:(value:StudyHistoryResult)=>void;loadHistory.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));await click('Show history');expect(host.textContent).toContain('Loading study history…');await act(async()=>root.render(<StudyHistory studyId="b" loadHistory={loadHistory}/>));await act(async()=>release(initial));expect(host.textContent).not.toContain('Initial revision');expect(host.textContent).toContain('Show history');
 let release2!:(value:StudyHistoryResult)=>void;loadHistory.mockImplementationOnce(()=>new Promise(resolve=>{release2=resolve;}));await click('Show history');await click('Hide history');await act(async()=>release2(initial));expect(host.textContent).not.toContain('Initial revision');
});
it('ignores a delayed result after account view unmount',async()=>{
 let release!:(value:StudyHistoryResult)=>void;loadHistory.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));await click('Show history');await act(async()=>root.render(<p>Signed out</p>));await act(async()=>release(initial));expect(host.textContent).toBe('Signed out');
});
