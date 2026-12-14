import { z } from 'zod';

/** Names of the datasets the analyst can query. Each maps to a read-only SQL view. */
export const DATASET_NAMES = ['applications', 'transactions', 'customers'] as const;
export type DatasetName = (typeof DATASET_NAMES)[number];

export type ColumnType = 'string' | 'number' | 'date';
export type CellValue = string | number | null;
export type Row = Record<string, CellValue>;

export const METRIC_FNS = ['count', 'sum', 'avg', 'min', 'max', 'count_distinct', 'rate'] as const;
export type MetricFn = (typeof METRIC_FNS)[number];

export const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'between'] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const DATE_GRAINS = ['day', 'month', 'year'] as const;
export type DateGrain = (typeof DATE_GRAINS)[number];

const scalar = z.union([z.string().max(100), z.number().finite()]);

/**
 * The only thing an AI planner is allowed to produce: a structured, declarative query.
 * It never contains SQL text. SQL is compiled server-side from a validated spec.
 */
export const querySpecSchema = z
  .object({
    dataset: z.enum(DATASET_NAMES),
    metrics: z
      .array(
        z.object({
          fn: z.enum(METRIC_FNS),
          column: z.string().max(64).optional(),
          /** For `rate`: the column value counted in the numerator (e.g. status = Rejected). */
          value: z.string().max(64).optional(),
        }),
      )
      .max(3)
      .default([]),
    /** List mode: return individual rows with these columns (mutually exclusive with metrics/groupBy). */
    columns: z.array(z.string().max(64)).max(8).default([]),
    groupBy: z
      .array(z.object({ column: z.string().max(64), grain: z.enum(DATE_GRAINS).optional() }))
      .max(2)
      .default([]),
    filters: z
      .array(
        z.object({
          column: z.string().max(64),
          op: z.enum(FILTER_OPS),
          value: z.union([scalar, z.array(scalar).min(1).max(20)]),
        }),
      )
      .max(8)
      .default([]),
    orderBy: z
      .array(z.object({ by: z.string().max(64), dir: z.enum(['asc', 'desc']) }))
      .max(2)
      .default([]),
    limit: z.number().int().min(1).max(100).default(50),
  })
  .strict();

export type QuerySpec = z.infer<typeof querySpecSchema>;

export const askRequestSchema = z
  .object({
    question: z
      .string({ required_error: 'question is required' })
      .trim()
      .min(3, 'question must be at least 3 characters')
      .max(500, 'question must be at most 500 characters'),
    /** Spec of the previous answer, so follow-ups like "what about SME?" can refine it. Untrusted: re-validated. */
    previousSpec: querySpecSchema.optional(),
  })
  .strict();

export type PlanResult =
  | { kind: 'spec'; spec: QuerySpec; rationale: string[]; planner: string; note?: string }
  | { kind: 'unsupported'; reason: string; planner: string };

export interface QueryPlanner {
  readonly name: string;
  plan(question: string, previous?: QuerySpec): Promise<PlanResult>;
}

export type VisualizationKind = 'kpi' | 'table' | 'bar' | 'line';

export type ColumnUnit = 'currency' | 'percent';

export interface ResultColumn {
  name: string;
  label: string;
  type: ColumnType;
  /** Presentation hint: currency columns are shown with ₹, percent columns with %. */
  unit?: ColumnUnit;
}

export interface ChartHint {
  /** Column on the x axis (category or time). */
  xKey: string;
  /** Measure column plotted on the y axis. */
  valueKey: string;
  /** Optional second dimension: one series per distinct value. */
  seriesKey?: string;
}

export interface QueryResponseData {
  question: string;
  answer: string;
  dataset: DatasetName;
  rationale: string[];
  spec: QuerySpec;
  sql: { text: string; params: Array<string | number> };
  result: { columns: ResultColumn[]; rows: Row[]; rowCount: number; truncated: boolean };
  visualization: { primary: VisualizationKind; available: VisualizationKind[]; chart?: ChartHint };
}

export interface ResponseMeta {
  requestId: string;
  durationMs: number;
  planner?: string;
  note?: string;
}

export type ErrorCode =
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED_QUESTION'
  | 'INVALID_QUERY_PLAN'
  | 'QUERY_FAILED'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export type ApiSuccess<T> = { ok: true; data: T; meta: ResponseMeta };
export type ApiFailure = {
  ok: false;
  error: { code: ErrorCode; message: string; details?: string[]; suggestions?: string[] };
  meta: ResponseMeta;
};
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;
