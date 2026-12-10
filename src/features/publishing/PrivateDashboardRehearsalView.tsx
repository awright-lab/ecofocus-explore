import type { PrivateDashboardPackage } from "./privateDashboardRehearsal";

/** An isolated view of the publication package; does not accept a draft,
 * session, query, dataset, viewer grant, or editable report state. */
export function PrivateDashboardRehearsalView({ dashboard }: { dashboard: PrivateDashboardPackage }) {
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  return <article aria-label="Read-only synthetic dashboard">
    <header><p>Offline rehearsal · Sample data</p><h1>{dashboard.title}</h1></header>
    {dashboard.pages.map((page, index) => <section key={index}>
      <h2>{page.title}</h2>
      {page.tables.map((table, columnIndex) => <table key={columnIndex}>
        <caption>{table.title} ({table.unit})</caption>
        <thead><tr><th scope="col">Response</th>{table.columns.map((column, i) => <th scope="col" key={i}>{column}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, i) => <tr key={i}><th scope="row">{row.label}</th>
          {row.values.map((value, j) => <td key={j}>{value === null ? "Not available" : number.format(value) + "%"}</td>)}
        </tr>)}</tbody>
      </table>)}
    </section>)}
  </article>;
}
