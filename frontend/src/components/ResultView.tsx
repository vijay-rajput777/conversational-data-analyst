import { useRef, useState } from 'react';
import type { QueryResponseData, ResponseMeta, VisualizationKind } from '../types';
import { chartToPngBlob, downloadBlob } from '../utils/chartImage';
import { toCsv, toTsv } from '../utils/data';
import { ChartView } from './ChartView';
import { CopyButton } from './CopyButton';
import { DataTable } from './DataTable';
import { KpiCard } from './KpiCard';

const TAB_LABEL: Record<VisualizationKind, string> = { kpi: 'KPI', table: 'Table', bar: 'Bar chart', line: 'Line chart' };

export function ResultView({ data, meta }: { data: QueryResponseData; meta: ResponseMeta }) {
  const { visualization: viz, result } = data;
  const [view, setView] = useState<VisualizationKind>(viz.primary);
  const [showDetails, setShowDetails] = useState(false);
  const chartRef = useRef<HTMLDivElement>(null);
  const metric = result.columns.find((c) => c.type === 'number' && c.name === viz.chart?.valueKey) ?? result.columns.find((c) => c.type === 'number');

  const copyChartImage = async (): Promise<'downloaded' | void> => {
    if (!chartRef.current) throw new Error('No chart');
    // Hand the clipboard a promise right away so the click's user-gesture permission is not lost
    // while the image renders (required by Safari/Firefox, harmless in Chrome).
    const blobPromise = chartToPngBlob(chartRef.current);
    blobPromise.catch(() => undefined);
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('Image clipboard unsupported');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
    } catch {
      // Clipboard refused the image: give the user the PNG as a file instead.
      downloadBlob(await blobPromise, 'chart.png');
      return 'downloaded';
    }
  };

  const chartHint = viz.chart;
  return (
    <div className="result">
      <p className="answer">{data.answer}</p>

      {viz.available.length > 1 && (
        <div className="tabs" role="tablist">
          {viz.available.map((k) => (
            <button key={k} role="tab" aria-selected={view === k} className={`tab ${view === k ? 'active' : ''}`} onClick={() => setView(k)}>
              {TAB_LABEL[k]}
            </button>
          ))}
        </div>
      )}

      {view === 'kpi' && metric && <KpiCard label={metric.label} value={(result.rows[0]?.[metric.name] as number | null | undefined) ?? null} unit={metric.unit} />}
      {view === 'table' && <DataTable columns={result.columns} rows={result.rows} />}
      {(view === 'bar' || view === 'line') && chartHint && <ChartView ref={chartRef} kind={view} rows={result.rows} hint={chartHint} columns={result.columns} />}
      {result.truncated && <p className="muted">Results were truncated to the row limit.</p>}

      <div className="actions">
        <CopyButton label="Copy answer" getText={() => data.answer} />
        <CopyButton label="Copy data (CSV)" getText={() => toCsv(result.columns, result.rows)} />
        <CopyButton label="Copy data (table)" getText={() => toTsv(result.columns, result.rows)} />
        <CopyButton label="Copy JSON" getText={() => JSON.stringify(result.rows, null, 2)} />
        {(view === 'bar' || view === 'line') && <CopyButton label="Copy chart image" onCopy={copyChartImage} />}
        <button type="button" className="btn btn-ghost" onClick={() => setShowDetails((s) => !s)}>{showDetails ? 'Hide query' : 'Show query'}</button>
      </div>

      {showDetails && (
        <div className="details">
          <ul>{data.rationale.map((r) => <li key={r}>{r}</li>)}</ul>
          <pre>{data.sql.text}{'\n'}-- params: {JSON.stringify(data.sql.params)}</pre>
          <CopyButton label="Copy SQL" getText={() => data.sql.text} />
        </div>
      )}
      <p className="meta">{result.rowCount} row(s) · {meta.durationMs} ms · planner: {meta.planner ?? 'n/a'}{meta.note ? ` · ${meta.note}` : ''}</p>
    </div>
  );
}
