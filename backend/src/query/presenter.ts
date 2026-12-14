import { getColumn, getDataset } from '../catalog/catalog.js';
import type { ChartHint, ColumnUnit, QuerySpec, ResultColumn, Row, VisualizationKind } from '../types.js';
import { groupAlias, metricAlias } from './validator.js';

const METRIC_LABELS: Record<string, string> = { count: 'Count', min: 'Minimum', max: 'Maximum', avg: 'Average', sum: 'Total', count_distinct: 'Distinct' };

/** Unit of a metric output: rates are percentages; sum/avg/min/max of money stay money. */
function metricUnit(spec: QuerySpec, m: QuerySpec['metrics'][number]): ColumnUnit | undefined {
  if (m.fn === 'rate') return 'percent';
  if (m.fn === 'count' || m.fn === 'count_distinct' || !m.column) return undefined;
  return getColumn(getDataset(spec.dataset), m.column)?.currency ? 'currency' : undefined;
}

export function buildColumns(spec: QuerySpec): ResultColumn[] {
  const dataset = getDataset(spec.dataset);
  const cols: ResultColumn[] = [];
  for (const name of spec.columns) {
    const def = getColumn(dataset, name);
    cols.push({ name, label: def?.label ?? name, type: def?.type ?? 'string', ...(def?.currency ? { unit: 'currency' as const } : {}) });
  }
  for (const g of spec.groupBy) {
    const def = getColumn(dataset, g.column);
    cols.push({
      name: groupAlias(g.column, g.grain),
      label: g.grain ? g.grain[0]?.toUpperCase() + g.grain.slice(1) : (def?.label ?? g.column),
      type: g.grain ? 'date' : 'string',
    });
  }
  for (const m of spec.metrics) {
    const def = m.column ? getColumn(dataset, m.column) : undefined;
    const label =
      m.fn === 'rate'
        ? `${m.value} rate (%)`
        : m.fn === 'count'
          ? 'Count'
          : `${METRIC_LABELS[m.fn] ?? m.fn} ${def?.label.toLowerCase() ?? ''}`.trim();
    const unit = metricUnit(spec, m);
    cols.push({ name: metricAlias(m.fn, m.column, m.value), label, type: 'number', ...(unit ? { unit } : {}) });
  }
  return cols;
}

export function chooseVisualization(spec: QuerySpec, rows: Row[]): { primary: VisualizationKind; available: VisualizationKind[]; chart?: ChartHint } {
  if (spec.columns.length > 0) return { primary: 'table', available: ['table'] };
  const firstMetric = spec.metrics[0];
  const valueKey = firstMetric ? metricAlias(firstMetric.fn, firstMetric.column, firstMetric.value) : '';
  const dims = spec.groupBy;
  if (dims.length === 0 && rows.length === 1 && spec.metrics.length === 1) {
    return { primary: 'kpi', available: ['kpi', 'table'] };
  }
  const timeDim = dims.find((d) => d.grain);
  const first = dims[0];
  if (first && rows.length > 0) {
    const xDim = timeDim ?? first;
    const other = dims.find((d) => d !== xDim);
    const chart: ChartHint = {
      xKey: groupAlias(xDim.column, xDim.grain),
      valueKey,
      ...(other ? { seriesKey: groupAlias(other.column, other.grain) } : {}),
    };
    if (timeDim) return { primary: 'line', available: ['line', 'bar', 'table'], chart };
    return { primary: 'bar', available: ['bar', 'table'], chart };
  }
  return { primary: 'table', available: ['table'] };
}

const fmt = (n: number): string => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const withUnit = (n: number, unit?: ColumnUnit): string => (unit === 'currency' ? `₹${fmt(n)}` : unit === 'percent' ? `${fmt(n)}%` : fmt(n));

function describeMetric(spec: QuerySpec): string {
  const m = spec.metrics[0];
  if (!m) return 'value';
  const dataset = getDataset(spec.dataset);
  const col = m.column ? getColumn(dataset, m.column)?.label.toLowerCase() : undefined;
  switch (m.fn) {
    case 'count': return `number of ${dataset.name}`;
    case 'rate': return `${String(m.value).toLowerCase()} rate`;
    case 'sum': return `total ${col}`;
    case 'avg': return `average ${col}`;
    case 'count_distinct': return `distinct ${col}`;
    default: return `${m.fn} ${col}`;
  }
}

/** Deterministic plain-language summary of the result. */
export function buildAnswer(spec: QuerySpec, rows: Row[]): string {
  if (rows.length === 0) return 'No data matched your question.';
  if (spec.columns.length > 0) {
    const label = getDataset(spec.dataset).label.toLowerCase();
    return `Showing ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} from ${label}${rows.length >= spec.limit ? ` (limited to ${spec.limit})` : ''}.`;
  }
  const m = spec.metrics[0];
  if (!m) return '';
  const key = metricAlias(m.fn, m.column, m.value);
  const unit = metricUnit(spec, m);
  const metric = describeMetric(spec);
  if (spec.groupBy.length === 0) {
    const v = rows[0]?.[key];
    return `The ${metric} is ${typeof v === 'number' ? withUnit(v, unit) : String(v)}.`;
  }
  const labelOf = (r: Row) => spec.groupBy.map((g) => String(r[groupAlias(g.column, g.grain)])).join(' / ');
  const valueOf = (r: Row) => Number(r[key] ?? 0);
  const timeGrouped = spec.groupBy.some((g) => g.grain);
  const total = rows.reduce((s, r) => s + valueOf(r), 0);
  const maxRow = rows.reduce((a, b) => (valueOf(b) > valueOf(a) ? b : a));
  const minRow = rows.reduce((a, b) => (valueOf(b) < valueOf(a) ? b : a));
  if (timeGrouped) {
    const sumable = m.fn === 'count' || m.fn === 'sum';
    return `${rows.length} data points returned for ${metric}.${sumable ? ` Overall ${withUnit(total, unit)}.` : ''} Peak: ${labelOf(maxRow)} (${withUnit(valueOf(maxRow), unit)}); lowest: ${labelOf(minRow)} (${withUnit(valueOf(minRow), unit)}).`;
  }
  if (rows.length === 1) return `${labelOf(maxRow)} has ${withUnit(valueOf(maxRow), unit)} for ${metric}.`;
  return `Showing ${metric} across ${rows.length} groups. Highest: ${labelOf(maxRow)} (${withUnit(valueOf(maxRow), unit)}); lowest: ${labelOf(minRow)} (${withUnit(valueOf(minRow), unit)}).`;
}
