import { getColumn, getDataset, type ColumnDef, type DatasetDef } from '../catalog/catalog.js';
import { SpecValidationError } from '../errors.js';
import type { DateGrain, QuerySpec } from '../types.js';

const DATE_RE = /^\d{4}-\d{2}(-\d{2})?$/;

/** Output column name for each group-by / metric, derived server-side (never from user text). */
export function groupAlias(column: string, grain?: DateGrain): string {
  return grain ?? column;
}

export function metricAlias(fn: string, column?: string, value?: string): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  switch (fn) {
    case 'count':
      return 'count';
    case 'rate':
      return `${slug(value ?? 'match')}_rate_pct`;
    case 'sum':
      return `total_${column}`;
    case 'avg':
      return `avg_${column}`;
    case 'count_distinct':
      return `distinct_${column}`;
    default:
      return `${fn}_${column}`;
  }
}

function normaliseEnum(col: ColumnDef, raw: string | number): string | number {
  if (!col.values || typeof raw !== 'string') return raw;
  const match = col.values.find((v) => v.toLowerCase() === raw.trim().toLowerCase());
  return match ?? raw;
}

/**
 * Semantic validation of a structurally valid spec against the catalog.
 * Returns a normalised copy (canonical enum casing, default grain, default ordering).
 * Throws SpecValidationError listing every problem found.
 */
export function validateSpec(input: QuerySpec): QuerySpec {
  const issues: string[] = [];
  const dataset: DatasetDef = getDataset(input.dataset);
  const spec: QuerySpec = structuredClone(input);

  const listMode = spec.columns.length > 0;
  if (!listMode && spec.metrics.length === 0) issues.push('Provide at least one metric, or columns to list');
  if (listMode && (spec.metrics.length > 0 || spec.groupBy.length > 0)) issues.push('A list query cannot also have metrics or groupBy');
  const listed = new Set<string>();
  for (const c of spec.columns) {
    if (!getColumn(dataset, c)) issues.push(`Unknown column "${c}" in dataset "${dataset.name}"`);
    if (listed.has(c)) issues.push(`Duplicate column "${c}"`);
    listed.add(c);
  }

  // Metrics
  const aliases = new Set<string>();
  for (const m of spec.metrics) {
    const col = m.column ? getColumn(dataset, m.column) : undefined;
    if (m.column && !col) issues.push(`Unknown column "${m.column}" in dataset "${dataset.name}"`);
    switch (m.fn) {
      case 'count':
        if (m.column) issues.push('count does not take a column');
        break;
      case 'sum':
      case 'avg':
      case 'min':
      case 'max':
        if (!col) issues.push(`${m.fn} requires a numeric column`);
        else if (col.type !== 'number') issues.push(`${m.fn} requires a numeric column, "${col.name}" is ${col.type}`);
        break;
      case 'count_distinct':
        if (!col) issues.push('count_distinct requires a column');
        break;
      case 'rate': {
        if (!col || col.type !== 'string' || !col.values) {
          issues.push('rate requires an enumerated string column such as status');
        } else {
          const v = m.value ? normaliseEnum(col, m.value) : undefined;
          if (typeof v !== 'string' || !col.values.includes(v)) {
            issues.push(`rate value must be one of: ${col.values.join(', ')}`);
          } else {
            m.value = v;
          }
        }
        break;
      }
    }
    const alias = metricAlias(m.fn, m.column, m.value);
    if (aliases.has(alias)) issues.push(`Duplicate metric "${alias}"`);
    aliases.add(alias);
  }

  // Group by
  const groupNames = new Set<string>();
  for (const g of spec.groupBy) {
    const col = getColumn(dataset, g.column);
    if (!col) {
      issues.push(`Unknown group-by column "${g.column}"`);
      continue;
    }
    if (col.type === 'number') issues.push(`Cannot group by numeric column "${g.column}"`);
    if (col.type === 'date') g.grain ??= 'month';
    else if (g.grain) issues.push(`grain only applies to date columns, "${g.column}" is ${col.type}`);
    const name = groupAlias(g.column, g.grain);
    if (groupNames.has(name)) issues.push(`Duplicate group-by "${name}"`);
    groupNames.add(name);
  }

  // Filters
  for (const f of spec.filters) {
    const col = getColumn(dataset, f.column);
    if (!col) {
      issues.push(`Unknown filter column "${f.column}"`);
      continue;
    }
    const values = Array.isArray(f.value) ? f.value : [f.value];
    if (f.op === 'in' && !Array.isArray(f.value)) issues.push(`"in" filter on "${col.name}" needs a list`);
    if (f.op !== 'in' && f.op !== 'between' && Array.isArray(f.value)) issues.push(`"${f.op}" filter on "${col.name}" needs a single value`);
    if (f.op === 'between' && (!Array.isArray(f.value) || f.value.length !== 2)) issues.push(`"between" filter on "${col.name}" needs exactly two values`);
    if (col.type === 'string' && !['eq', 'neq', 'in'].includes(f.op)) issues.push(`"${f.op}" is not valid for text column "${col.name}"`);
    for (const v of values) {
      if (col.type === 'number' && typeof v !== 'number') issues.push(`"${col.name}" filter values must be numbers`);
      if (col.type === 'date' && !(typeof v === 'string' && DATE_RE.test(v))) issues.push(`"${col.name}" filter values must be dates like 2026-01-31`);
      if (col.type === 'string' && typeof v !== 'string') issues.push(`"${col.name}" filter values must be text`);
    }
    if (col.type === 'string' && col.values) {
      const norm = values.map((v) => normaliseEnum(col, v));
      const bad = norm.filter((v) => typeof v !== 'string' || !col.values?.includes(v));
      if (bad.length) issues.push(`Invalid value(s) for "${col.name}": ${bad.join(', ')}. Allowed: ${col.values.join(', ')}`);
      f.value = Array.isArray(f.value) ? (norm as string[]) : (norm[0] as string);
    }
  }

  // Ordering
  const outputs = new Set<string>(listMode ? listed : [...groupNames, ...aliases]);
  for (const o of spec.orderBy) {
    if (!outputs.has(o.by)) issues.push(`Cannot order by "${o.by}". Choose one of: ${[...outputs].join(', ')}`);
  }

  if (issues.length) throw new SpecValidationError(issues);

  if (spec.orderBy.length === 0 && listMode) {
    const numeric = spec.columns.find((c) => getColumn(dataset, c)?.type === 'number');
    spec.orderBy = numeric ? [{ by: numeric, dir: 'desc' }] : [{ by: spec.columns[0] as string, dir: 'asc' }];
  } else if (spec.orderBy.length === 0 && spec.groupBy.length > 0) {
    const timeGroup = spec.groupBy.find((g) => g.grain);
    if (timeGroup) spec.orderBy = [{ by: groupAlias(timeGroup.column, timeGroup.grain), dir: 'asc' }];
    else {
      const first = spec.metrics[0];
      if (first) spec.orderBy = [{ by: metricAlias(first.fn, first.column, first.value), dir: 'desc' }];
    }
  }
  return spec;
}
