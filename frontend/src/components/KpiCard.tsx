import type { ColumnUnit } from '../types';
import { formatValue } from '../utils/data';

export function KpiCard({ label, value, unit }: { label: string; value: number | string | null; unit?: ColumnUnit }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{typeof value === 'number' ? formatValue(value, unit) : (value ?? '—')}</div>
    </div>
  );
}
