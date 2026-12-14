import type { ChartHint, ColumnUnit, ResultColumn, Row } from '../types';

export function toCsv(columns: ResultColumn[], rows: Row[]): string {
  const esc = (v: unknown): string => {
    let s = v === null || v === undefined ? '' : String(v);
    // Neutralise spreadsheet formula injection.
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.name])).join(','))].join('\n');
}

export function toTsv(columns: ResultColumn[], rows: Row[]): string {
  const clean = (v: unknown) => String(v ?? '').replace(/[\t\r\n]+/g, ' ');
  return [columns.map((c) => clean(c.label)).join('\t'), ...rows.map((r) => columns.map((c) => clean(r[c.name])).join('\t'))].join('\n');
}

/** Turns long-form rows into one object per x value with one key per series (for multi-series charts). */
export function pivotForChart(rows: Row[], hint: ChartHint): { data: Array<Record<string, string | number>>; series: string[] } {
  if (!hint.seriesKey) {
    return {
      data: rows.map((r) => ({ [hint.xKey]: String(r[hint.xKey] ?? ''), [hint.valueKey]: Number(r[hint.valueKey] ?? 0) })),
      series: [hint.valueKey],
    };
  }
  const series = new Set<string>();
  const byX = new Map<string, Record<string, string | number>>();
  for (const r of rows) {
    const x = String(r[hint.xKey] ?? '');
    const s = String(r[hint.seriesKey] ?? '');
    series.add(s);
    const entry = byX.get(x) ?? { [hint.xKey]: x };
    entry[s] = Number(r[hint.valueKey] ?? 0);
    byX.set(x, entry);
  }
  const data = [...byX.values()].sort((a, b) => String(a[hint.xKey]).localeCompare(String(b[hint.xKey])));
  const list = [...series].sort();
  for (const d of data) for (const s of list) d[s] ??= 0;
  return { data, series: list };
}

export function formatNumber(n: number): string {
  return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Display formatting only: ₹ prefix for money, % suffix for rates. Copied data stays raw numbers. */
export function formatValue(n: number, unit?: ColumnUnit): string {
  const s = formatNumber(n);
  return unit === 'currency' ? `₹${s}` : unit === 'percent' ? `${s}%` : s;
}
