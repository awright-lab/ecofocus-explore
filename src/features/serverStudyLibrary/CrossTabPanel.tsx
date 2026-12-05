import { useEffect, useId, useRef, useState } from 'react';
import './crossTabPanel.css';

export type CrossTabResult =
  | { status: 'available'; rows: string[]; columns: string[]; counts: number[][] }
  | { status: 'unavailable'; reason: 'label_limit' | 'category_limit' | 'cell_limit' | 'response_limit' | 'processing_error' };
export type CrossTabSummary = { id: string; rowColumn: number; columnColumn: number; total: number; valid: number; missing: number; crosstab: CrossTabResult };
export type CrossTabLoader = (id: string, rowColumn: number, columnColumn: number, total: number) => Promise<CrossTabSummary>;

type State = { studyId: string; row: string; column: string } & (
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'complete'; value: CrossTabSummary }
);
const unavailable: Record<Extract<CrossTabResult, {status:'unavailable'}>['reason'], string> = {
  label_limit: 'A value exceeds 256 UTF-8 bytes.',
  category_limit: 'A column has more than 12 distinct values among valid pairs.',
  cell_limit: 'The table would exceed 144 cells.',
  response_limit: 'The response would exceed 16 KiB.',
  processing_error: 'The exact cross-tab could not be processed.',
};

/** The parent supplies the bounded, owner-scoped service; this view never reads rows. */
export function CrossTabPanel({ studyId, headers, total, load }: { studyId: string; headers: string[]; total: number; load: CrossTabLoader }) {
  const [row, setRow] = useState('');
  const [column, setColumn] = useState('');
  const [state, setState] = useState<State | null>(null);
  const generation = useRef(0);
  const helpId = useId();
  useEffect(() => { setRow(''); setColumn(''); setState(null); return () => { generation.current++; }; }, [studyId]);
  const current = state?.studyId === studyId && state.row === row && state.column === column ? state : null;
  function change(which: 'row' | 'column', value: string) {
    generation.current++; setState(null);
    if (which === 'row') setRow(value); else setColumn(value);
  }
  async function calculate() {
    if (!row || !column || row === column) return;
    const ticket = ++generation.current;
    const context = { studyId, row, column };
    setState({ ...context, status: 'loading' });
    try {
      const value = await load(studyId, Number(row) - 1, Number(column) - 1, total);
      if (ticket === generation.current) setState({ ...context, status: 'complete', value });
    } catch (error) {
      if (ticket === generation.current) setState({ ...context, status: 'error', message: error instanceof Error ? error.message : 'Cross-tab unavailable.' });
    }
  }
  return <section className="cross-tab-panel" aria-label="Full-study cross-tab">
    <h4>Full-study cross-tab</h4>
    <p id={helpId}>Choose two different source columns. Counts use the entire saved study, including every page. A valid pair has a nonblank value in both columns; pairs missing either value are excluded and reported separately.</p>
    <div className="cross-tab-controls">
      <label>Row column <select value={row} aria-describedby={helpId} onChange={event => change('row', event.target.value)}><option value="">Select a column</option>{headers.map((header,index) => <option key={index} value={index + 1}>Column {index + 1}: {header || '(blank header)'}</option>)}</select></label>
      <label>Column column <select value={column} aria-describedby={helpId} onChange={event => change('column', event.target.value)}><option value="">Select a column</option>{headers.map((header,index) => <option key={index} value={index + 1}>Column {index + 1}: {header || '(blank header)'}</option>)}</select></label>
    </div>
    {row && row === column && <p>Choose two different columns.</p>}
    <button type="button" disabled={!row || !column || row === column || current?.status === 'loading'} onClick={() => void calculate()}>Calculate cross-tab</button>
    {current?.status === 'loading' && <p role="status">Calculating full-study cross-tab…</p>}
    {current?.status === 'error' && <p role="alert">{current.message}</p>}
    {current?.status === 'complete' && <>
      <p role="status">Valid-pair denominator: {current.value.valid.toLocaleString()} · Missing pairs: {current.value.missing.toLocaleString()} · Total rows: {current.value.total.toLocaleString()}</p>
      {current.value.crosstab.status === 'unavailable' ? <p role="status">Cross-tab unavailable: {unavailable[current.value.crosstab.reason]} No partial table is shown.</p> : current.value.valid === 0 ? <p>No valid pairs: at least one value is blank in every row.</p> : <div className="cross-tab-scroll" role="region" aria-label="Scrollable full-study cross-tab" tabIndex={0}>
        <table aria-label="Full-study cross-tab counts"><caption>Exact pair counts; denominator: {current.value.valid.toLocaleString()} valid pairs</caption>
          <thead><tr><th scope="col">Row value / column value</th>{current.value.crosstab.columns.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{current.value.crosstab.rows.map((label, r) => <tr key={label}><th scope="row">{label}</th>{current.value.crosstab.status === 'available' && current.value.crosstab.counts[r].map((count,c) => <td key={c}>{count.toLocaleString()}</td>)}</tr>)}</tbody>
        </table>
      </div>}
    </>}
  </section>;
}
