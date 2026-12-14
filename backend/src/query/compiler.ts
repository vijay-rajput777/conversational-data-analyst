import { getColumn, getDataset } from '../catalog/catalog.js';
import type { DateGrain, QuerySpec } from '../types.js';
import { groupAlias, metricAlias } from './validator.js';

export interface CompiledQuery {
  text: string;
  params: Array<string | number>;
}

const GRAIN_FORMAT: Record<DateGrain, string> = { day: '%Y-%m-%d', month: '%Y-%m', year: '%Y' };

/** Identifiers come only from the catalog (whitelisted by the validator) and are always quoted. */
const q = (ident: string): string => `"${ident.replace(/"/g, '""')}"`;

/**
 * Compiles an already-validated spec into parameterised SQL. All values are bound
 * parameters; all identifiers are catalog entries. Call validateSpec first.
 */
export function compileSpec(spec: QuerySpec): CompiledQuery {
  const dataset = getDataset(spec.dataset);
  const selectParams: Array<string | number> = [];
  const whereParams: Array<string | number> = [];
  const selects: string[] = [];
  const groups: string[] = [];

  for (const g of spec.groupBy) {
    const alias = q(groupAlias(g.column, g.grain));
    const expr = g.grain ? `strftime('${GRAIN_FORMAT[g.grain]}', ${q(g.column)})` : q(g.column);
    selects.push(`${expr} AS ${alias}`);
    groups.push(expr);
  }

  for (const c of spec.columns) selects.push(q(c));

  for (const m of spec.metrics) {
    const alias = q(metricAlias(m.fn, m.column, m.value));
    const col = m.column ? q(m.column) : '';
    switch (m.fn) {
      case 'count':
        selects.push(`COUNT(*) AS ${alias}`);
        break;
      case 'count_distinct':
        selects.push(`COUNT(DISTINCT ${col}) AS ${alias}`);
        break;
      case 'sum':
      case 'avg':
      case 'min':
      case 'max':
        selects.push(`ROUND(${m.fn.toUpperCase()}(${col}), 2) AS ${alias}`);
        break;
      case 'rate':
        selects.push(`ROUND(100.0 * SUM(CASE WHEN ${col} = ? THEN 1 ELSE 0 END) / COUNT(*), 2) AS ${alias}`);
        selectParams.push(String(m.value));
        break;
    }
  }

  const where: string[] = [];
  for (const f of spec.filters) {
    const col = q(f.column);
    const def = getColumn(dataset, f.column);
    if (!def) throw new Error(`Unvalidated column ${f.column}`);
    const values = Array.isArray(f.value) ? f.value : [f.value];
    switch (f.op) {
      case 'eq': where.push(`${col} = ?`); break;
      case 'neq': where.push(`${col} <> ?`); break;
      case 'gt': where.push(`${col} > ?`); break;
      case 'gte': where.push(`${col} >= ?`); break;
      case 'lt': where.push(`${col} < ?`); break;
      case 'lte': where.push(`${col} <= ?`); break;
      case 'in': where.push(`${col} IN (${values.map(() => '?').join(', ')})`); break;
      case 'between': where.push(`${col} BETWEEN ? AND ?`); break;
    }
    whereParams.push(...values);
  }

  const order = spec.orderBy.map((o) => `${q(o.by)} ${o.dir === 'asc' ? 'ASC' : 'DESC'}`);

  const text = [
    `SELECT ${selects.join(', ')}`,
    `FROM ${q(dataset.view)}`,
    where.length ? `WHERE ${where.join(' AND ')}` : '',
    groups.length ? `GROUP BY ${groups.join(', ')}` : '',
    order.length ? `ORDER BY ${order.join(', ')}` : '',
    'LIMIT ?',
  ]
    .filter(Boolean)
    .join(' ');

  return { text, params: [...selectParams, ...whereParams, spec.limit] };
}
