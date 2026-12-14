import { forwardRef, useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ChartHint, ResultColumn, Row } from '../types';
import { formatValue, pivotForChart } from '../utils/data';

const COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2'];

interface Props { kind: 'bar' | 'line'; rows: Row[]; hint: ChartHint; columns: ResultColumn[] }

export const ChartView = forwardRef<HTMLDivElement, Props>(function ChartView({ kind, rows, hint, columns }, ref) {
  const { data, series } = useMemo(() => pivotForChart(rows, hint), [rows, hint]);
  const valueCol = columns.find((c) => c.name === hint.valueKey);
  const valueLabel = valueCol?.label ?? hint.valueKey;
  const unit = valueCol?.unit;
  const seriesName = (s: string) => (s === hint.valueKey ? valueLabel : s);
  const common = { data, margin: { top: 8, right: 16, bottom: 8, left: 8 } };
  const axes = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
      <XAxis dataKey={hint.xKey} tick={{ fontSize: 12 }} interval={0} angle={data.length > 6 ? -30 : 0} textAnchor={data.length > 6 ? 'end' : 'middle'} height={data.length > 6 ? 80 : 30} />
      <YAxis tick={{ fontSize: 12 }} tickFormatter={(v: number) => formatValue(v, unit)} width={90} />
      <Tooltip formatter={(v: number) => formatValue(v, unit)} />
      {(series.length > 1 || hint.seriesKey) && <Legend />}
    </>
  );
  return (
    <div ref={ref} className="chart" role="img" aria-label={`${kind} chart of ${valueLabel}`}>
      <ResponsiveContainer width="100%" height={340}>
        {kind === 'bar' ? (
          <BarChart {...common}>
            {axes}
            {series.map((s, i) => <Bar key={s} dataKey={s} name={seriesName(s)} fill={COLORS[i % COLORS.length]} isAnimationActive={false} />)}
          </BarChart>
        ) : (
          <LineChart {...common}>
            {axes}
            {series.map((s, i) => <Line key={s} type="monotone" dataKey={s} name={seriesName(s)} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={data.length < 30} isAnimationActive={false} />)}
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
});
