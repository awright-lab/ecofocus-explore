// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ServerStudyLibrary } from '../ServerStudyLibrary';

const api = vi.hoisted(() => ({ listServerStudies: vi.fn(), openServerStudy: vi.fn(), summarizeServerStudy: vi.fn() }));
vi.mock('../serverStudyLibrary', () => ({ ...api, listServerStudiesPage: async () => ({studies: await api.listServerStudies(), nextCursor:null}), crossTabServerStudy: vi.fn(), restoreBatchedCopy: vi.fn(), loadStudyHistory: vi.fn(), isPagedStudy: (study: {kind?: string}) => study.kind === 'paged' }));
vi.mock('../pendingSaveRecovery', () => ({ pendingSaveHandles: () => [], hasExpiredRecoveryNotice: () => false, forgetPendingSave: vi.fn() }));
let host: HTMLDivElement, root: Root;
const flush = async () => { await act(async () => { await Promise.resolve(); }); };
const click = async (text: string) => { const button = [...host.querySelectorAll('button')].find(b => b.textContent === text)!; await act(async () => button.click()); await flush(); };
const choose = async (value: string) => { const select = host.querySelector('select')!; await act(async () => { select.value = value; select.dispatchEvent(new Event('change', {bubbles:true})); }); await flush(); };
beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  api.listServerStudies.mockResolvedValue([{id:'synthetic',title:'Synthetic'}]);
  api.openServerStudy.mockImplementation(async (_id, page=0) => ({kind:'paged',id:'synthetic',title:'Synthetic',rowCount:101,headers:['Color','Shape'],page,pageCount:2,start:page*100,rows:page ? [['Blue','Round']] : Array.from({length:100},()=>['Red','Square'])}));
  api.summarizeServerStudy.mockImplementation(async (_id, column) => column === 0 ? {id:'synthetic',column,total:101,populated:100,blank:1,frequencies:{status:'available',entries:[{label:'Red',count:70},{label:'Blue',count:20}],other:10}} : {id:'synthetic',column,total:101,populated:101,blank:0,frequencies:{status:'available',entries:[{label:'Round',count:101}],other:0}});
  await act(async () => root.render(<ServerStudyLibrary refresh={0}/>)); await flush();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });
it('renders chart and accessible table from the same whole-study summary through page and column changes', async () => {
  await click('Open Synthetic'); await choose('0');
  const chart = host.querySelector('[data-testid="frequency-chart"]')!;
  expect(chart.getAttribute('aria-hidden')).toBe('true');
  expect(chart.textContent).toContain('Blue20 (20.0%)'); expect(chart.textContent).toContain('Other (remaining values)10 (10.0%)');
  expect(host.querySelector('[aria-label="Full-study frequencies"]')!.textContent).toContain('Blue2020.0%');
  expect(host.textContent).toContain('Blank responses: 1');
  await click('Next page'); expect(api.summarizeServerStudy).toHaveBeenCalledTimes(1); expect(host.querySelector('[data-testid="frequency-chart"]')!.textContent).toContain('Red70 (70.0%)');
  await choose('1'); expect(host.querySelector('[data-testid="frequency-chart"]')!.textContent).toContain('Round101 (100.0%)'); expect(api.summarizeServerStudy).toHaveBeenCalledTimes(2);
});
it('clears charts for unavailable results, all blank columns, and refresh', async () => {
  await click('Open Synthetic');
  api.summarizeServerStudy.mockResolvedValueOnce({id:'synthetic',column:0,total:101,populated:101,blank:0,frequencies:{status:'unavailable',reason:'cardinality_limit'}});
  await choose('0'); expect(host.textContent).toContain('Frequencies unavailable'); expect(host.querySelector('[data-testid="frequency-chart"]')).toBeNull();
  api.summarizeServerStudy.mockResolvedValueOnce({id:'synthetic',column:1,total:101,populated:0,blank:101,frequencies:{status:'available',entries:[],other:0}});
  await choose('1'); expect(host.textContent).toContain('No nonblank responses'); expect(host.querySelector('[data-testid="frequency-chart"]')).toBeNull();
  await act(async () => root.render(<ServerStudyLibrary refresh={1}/>)); await flush(); expect(host.querySelector('[aria-label="Opened study"]')).toBeNull();
});
