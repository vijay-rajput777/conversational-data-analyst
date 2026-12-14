import type { ResultColumn, Row } from '../types';
import { formatValue } from '../utils/data';

export function DataTable({ columns, rows }: { columns: ResultColumn[]; rows: Row[] }) {
  if (rows.length === 0) return <p className="muted">No rows returned.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>{columns.map((c) => <th key={c.name} className={c.type === 'number' ? 'num' : ''}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => {
                const v = r[c.name];
                return <td key={c.name} className={c.type === 'number' ? 'num' : ''}>{typeof v === 'number' ? formatValue(v, c.unit) : (v ?? '—')}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
