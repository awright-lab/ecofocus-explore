// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ServerStudyLibrary } from '../ServerStudyLibrary';

const api = vi.hoisted(() => ({ listServerStudies: vi.fn(), openServerStudy: vi.fn(), summarizeServerStudy: vi.fn() }));
vi.mock('../serverStudyLibrary', () => ({ ...api, listServerStudiesPage: async () => ({studies: await api.listServerStudies(), nextCursor:null}), crossTabServerStudy: vi.fn(), restoreBatchedCopy: vi.fn(), loadStudyHistory: vi.fn(), isPagedStudy: (study: {kind?: string}) => study.kind === 'paged' }));
vi.mock('../pendingSaveRecovery', () => ({ pendingSaveHandles: () => [], hasExpiredRecoveryNotice: () => false, forgetPendingSave: vi.fn() }));
let host: HTMLDivElement, root: Root;
const flush = async () => act(async () => { await Promise.resolve(); });
const click = async (text: string) => { const button = [...host.querySelectorAll('button')].find(b => b.textContent === text)!; button.focus(); await act(async () => button.click()); await flush(); };
const choose = async (value: string) => { const select = host.querySelector('select')!; await act(async () => { select.value = value; select.dispatchEvent(new Event('change', {bubbles:true})); }); await flush(); };
beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  api.listServerStudies.mockResolvedValue([{id:'s',title:'Synthetic'}]);
  api.openServerStudy.mockImplementation(async (_id, page=0) => ({kind:'paged',id:'s',title:'Synthetic',rowCount:2,headers:['Repeated','Repeated',''],page,pageCount:2,start:page,rows:[['x','x','']]}));
  api.summarizeServerStudy.mockResolvedValue({id:'s',column:0,total:2,populated:1,blank:1,frequencies:{status:'available',entries:[{label:'x'.repeat(256),count:1}],other:0}});
  await act(async () => root.render(<ServerStudyLibrary refresh={0}/>)); await flush(); await click('Open Synthetic');
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });
it('distinguishes repeated and blank headers and announces summary with the correct denominator', async () => {
  expect([...host.querySelectorAll('[aria-label="Column summary"] option')].map(o=>o.textContent)).toEqual(['Select a column','Column 1: Repeated','Column 2: Repeated','Column 3: (blank header)']);
  const select=host.querySelector('select')!; expect(host.querySelector(`#${select.getAttribute('aria-describedby')}`)?.textContent).toContain('entire saved study');
  await choose('0'); expect(host.querySelector('.summary-announcement')?.textContent).toContain('1 nonblank and 1 blank');
  expect(host.textContent).toContain('denominator: 1'); expect(host.textContent).toContain('ten most frequent values');
  expect(host.querySelector('[aria-label="Full-study frequencies"]')?.textContent).toContain('x'.repeat(256));
  expect(host.querySelector('[aria-label="Scrollable study rows"]')?.getAttribute('tabindex')).toBe('0');
});
it('restores keyboard focus to the new page position after paging without refetching the summary', async () => {
  await choose('0'); await click('Next page');
  expect(document.activeElement?.textContent).toContain('Page 2 of 2'); expect(api.summarizeServerStudy).toHaveBeenCalledTimes(1);
  await click('Previous page'); expect(document.activeElement?.textContent).toContain('Page 1 of 2');
});
it.each(['label_limit','cardinality_limit','distinct_bytes_limit','response_limit','processing_error'])('preserves counts and suppresses the chart for %s', async reason => {
  api.summarizeServerStudy.mockResolvedValueOnce({id:'s',column:0,total:2,populated:1,blank:1,frequencies:{status:'unavailable',reason}});
  await choose('0'); expect(host.textContent).toContain('Frequencies unavailable'); expect(host.textContent).toContain('Populated: 1 · Blank: 1'); expect(host.querySelector('[data-testid="frequency-chart"]')).toBeNull();
});
it('reports an all-blank column without a chart or invented percentages', async () => {
  api.summarizeServerStudy.mockResolvedValueOnce({id:'s',column:0,total:2,populated:0,blank:2,frequencies:{status:'available',entries:[],other:0}});
  await choose('0'); expect(host.textContent).toContain('No nonblank responses'); expect(host.querySelector('[data-testid="frequency-chart"]')).toBeNull(); expect(host.querySelector('[aria-label="Full-study frequencies"]')?.textContent).toContain('—');
});
