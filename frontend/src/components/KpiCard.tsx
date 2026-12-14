import { formatNumber } from '../utils/data';

export function KpiCard({ label, value, suffix }: { label: string; value: number | string | null; suffix?: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{typeof value === 'number' ? formatNumber(value) : (value ?? '—')}{suffix}</div>
    </div>
  );
}
