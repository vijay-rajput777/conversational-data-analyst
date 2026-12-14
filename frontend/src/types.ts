// Mirrors the backend API contract (backend/src/types.ts).
export type CellValue = string | number | null;
export type Row = Record<string, CellValue>;
export type VisualizationKind = 'kpi' | 'table' | 'bar' | 'line';

export type ColumnUnit = 'currency' | 'percent';
export interface ResultColumn { name: string; label: string; type: 'string' | 'number' | 'date'; unit?: ColumnUnit }
export interface ChartHint { xKey: string; valueKey: string; seriesKey?: string }

export interface QueryResponseData {
  question: string;
  answer: string;
  dataset: string;
  rationale: string[];
  /** Opaque query spec; echoed back to the server as context for follow-up questions. */
  spec: unknown;
  sql: { text: string; params: Array<string | number> };
  result: { columns: ResultColumn[]; rows: Row[]; rowCount: number; truncated: boolean };
  visualization: { primary: VisualizationKind; available: VisualizationKind[]; chart?: ChartHint };
}

export interface ResponseMeta { requestId: string; durationMs: number; planner?: string; note?: string }
export interface ApiError { code: string; message: string; details?: string[]; suggestions?: string[] }
export type ApiResponse<T> = { ok: true; data: T; meta: ResponseMeta } | { ok: false; error: ApiError; meta: ResponseMeta };

export interface DatasetsData {
  datasets: Array<{ name: string; label: string; description: string }>;
  suggestedQuestions: string[];
}

export type ChatMessage =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'assistant'; status: 'loading' }
  | { id: string; role: 'assistant'; status: 'ok'; data: QueryResponseData; meta: ResponseMeta }
  | { id: string; role: 'assistant'; status: 'error'; error: ApiError };
