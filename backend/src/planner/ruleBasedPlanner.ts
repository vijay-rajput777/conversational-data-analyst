import { CATALOG, DEFAULT_LIST_COLUMNS, getColumn, getDataset, type DatasetDef } from '../catalog/catalog.js';
import type { DatasetName, PlanResult, QueryPlanner, QuerySpec } from '../types.js';
import { groupAlias, metricAlias } from '../query/validator.js';

type Metrics = QuerySpec['metrics'];
type Filters = QuerySpec['filters'];
type GroupBy = QuerySpec['groupBy'];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20,
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const DATASET_KEYWORDS: Record<DatasetName, Array<[RegExp, number]>> = {
  applications: [
    [/\bapplications?\b/, 3], [/\bonboard\w*\b/, 3], [/\b(approved|approval|rejected|rejection|pending)\b/, 3],
    [/\b(loan|loans|credit card|savings account|current account|product)\b/, 2], [/\bprocessing\b/, 2], [/\bdecision\b/, 1],
  ],
  transactions: [
    [/\btransactions?\b/, 4], [/\btxns?\b/, 4], [/\b(payments?|transfers?|deposits?|withdrawals?)\b/, 3],
    [/\b(spend|spent|spending)\b/, 3], [/\bchannel\b/, 2], [/\b(mobile|online|atm)\b/, 1],
  ],
  customers: [
    [/\bcustomers?\b/, 1], [/\b(how many|number of|count|average|total|show|list|compare|top|which)\b/, 1], [/\b(risk|balance|balances)\b/, 3], [/\b(joined|clients?|accounts? holders?)\b/, 2],
  ],
};

interface DimTerm { column: string; re: RegExp; datasets: DatasetName[] }
const DIMENSIONS: DimTerm[] = [
  { column: 'segment', re: /\bsegments?\b/, datasets: ['applications', 'transactions', 'customers'] },
  { column: 'branch_name', re: /\bbranch(es)?\b/, datasets: ['applications', 'transactions', 'customers'] },
  { column: 'region', re: /\bregions?\b/, datasets: ['applications', 'transactions', 'customers'] },
  { column: 'city', re: /\b(city|cities)\b/, datasets: ['applications', 'transactions', 'customers'] },
  { column: 'product', re: /\bproducts?\b/, datasets: ['applications'] },
  { column: 'status', re: /\b(status|statuses|outcomes?)\b/, datasets: ['applications'] },
  { column: 'channel', re: /\bchannels?\b/, datasets: ['transactions'] },
  { column: 'txn_type', re: /\b(transaction types?|txn types?|types?)\b/, datasets: ['transactions'] },
  { column: 'risk_rating', re: /\b(risk ratings?|risk levels?|risk)\b/, datasets: ['customers'] },
];

const RANK_WORDS = /\b(top|bottom|highest|lowest|largest|biggest|best|worst|most|least|fewest|smallest)\b/;
/** Phrases that signal "refine my previous question". */
const FOLLOW_CUE = /^(and|now|what about|how about|also|same|only|just|instead|then|break (it )?down|split (it )?by|filter|for|in|by|show (it|that|them))\b/;
/** Words that mean the user wants an aggregate, not a row listing. */
const AGGREGATE_WORDS =
  /\b(how many|number of|count|total|sum|average|avg|mean|rate|ratio|percent|percentage|value|amount|worth|spend|spent|per|by|monthly|daily|yearly|annual|annually|trend|over time|compare|versus|vs|each)\b/;

function wordToNumber(s: string): number | undefined {
  if (/^\d+$/.test(s)) return Number(s);
  return NUMBER_WORDS[s];
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Deterministic natural-language -> QuerySpec planner. Stands in for an LLM so the whole
 * product works offline and is testable. Produces the same declarative spec an LLM would.
 */
export class RuleBasedPlanner implements QueryPlanner {
  readonly name = 'rule-based';
  constructor(private readonly now: () => Date = () => new Date()) {}

  async plan(question: string, previous?: QuerySpec): Promise<PlanResult> {
    const text = question
      .toLowerCase()
      .replace(/customer segments?/g, 'segment')
      .replace(/[^a-z0-9%\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (/\b(drop|delete|truncate|alter|insert|update|exec|union|pragma|attach)\b/.test(text)) {
      return { kind: 'unsupported', planner: this.name, reason: 'I can only answer read-only analytical questions about the data.' };
    }

    const mentioned = this.pickDataset(text);
    const followUp = previous !== undefined && (!mentioned || (FOLLOW_CUE.test(text) && mentioned.name === previous.dataset));
    const dataset = followUp && previous ? getDataset(previous.dataset) : mentioned;
    if (!dataset) {
      return {
        kind: 'unsupported',
        planner: this.name,
        reason:
          'I could not tell which dataset that question is about. I can answer questions about onboarding applications, transactions, and customers/branches.',
      };
    }

    const rationale: string[] = followUp ? ['Follow-up: refining the previous question'] : [];
    rationale.push(`Dataset: ${dataset.label}`);

    const metricInfo = this.pickMetrics(text, dataset);
    const prevMetrics: Metrics = followUp && previous ? previous.metrics : [];
    const metrics: Metrics = metricInfo.explicit || prevMetrics.length === 0 ? metricInfo.metrics : prevMetrics;
    const hasRate = metrics.some((m) => m.fn === 'rate');

    // Enum value mentions -> filters (compare/multiple values also group)
    const newFilters: Filters = [];
    const mentionedDims = new Set<string>();
    for (const col of dataset.columns) {
      if (!col.values) continue;
      if (hasRate && col.name === 'status') continue;
      const found = col.values.filter((v) => this.valueMentioned(text, col.name, v));
      if (found.length === 0) continue;
      newFilters.push({ column: col.name, op: found.length === 1 ? 'eq' : 'in', value: found.length === 1 ? (found[0] as string) : found });
      rationale.push(`Filter: ${col.label} ${found.length === 1 ? '=' : 'in'} ${found.join(', ')}`);
      if (found.length > 1 || /\b(compare|comparison|versus|vs)\b/.test(text)) mentionedDims.add(col.name);
    }

    // Time grouping
    const grain =
      /\b(daily|per day|by day|each day)\b/.test(text) ? 'day'
      : /\b(yearly|annual|annually|per year|by year|each year)\b/.test(text) ? 'year'
      : /\b(monthly|per month|by month|each month|month over month|trend|over time)\b/.test(text) ? 'month'
      : undefined;
    const newTime: GroupBy = grain && dataset.dateColumn ? [{ column: dataset.dateColumn, grain }] : [];

    // Dimension grouping
    for (const d of DIMENSIONS) {
      if (!d.datasets.includes(dataset.name) || !getColumn(dataset, d.column)) continue;
      if (d.re.test(text)) mentionedDims.add(d.column);
    }
    const wantsCustomers =
      dataset.name !== 'customers' && /\bcustomers?\b/.test(text) && (RANK_WORDS.test(text) || /\b(by|per|each) customer\b/.test(text));
    if (wantsCustomers) mentionedDims.add('customer_name');
    if (dataset.name === 'customers' && /\b(top|largest|biggest|highest)\b.*\bcustomers?\b/.test(text) && AGGREGATE_WORDS.test(text) && !mentionedDims.size) {
      mentionedDims.add('customer_name');
    }
    const newDims: GroupBy = [...mentionedDims].map((column) => ({ column }));

    // Date range filters
    this.addDateFilters(text, dataset, newFilters, rationale);

    // Ranking
    const topMatch = text.match(/\b(top|bottom|first|last)\s+(\d+|[a-z]+)\b/);
    const topN = topMatch?.[2] ? wordToNumber(topMatch[2]) : undefined;
    const asc = /\b(bottom|lowest|least|fewest|smallest|worst)\b/.test(text);
    const desc = /\b(top|highest|most|largest|biggest|best)\b/.test(text);
    const ranking = asc || desc || topN !== undefined;

    const changed = newFilters.length > 0 || newDims.length > 0 || newTime.length > 0 || metricInfo.explicit || ranking;
    if (followUp && !changed) {
      return {
        kind: 'unsupported',
        planner: this.name,
        reason: 'I could not tell what to change in the previous answer. Try e.g. "what about Corporate?", "now by region" or "for 2026".',
      };
    }

    // ---- List mode (row-level) ----
    const prevList = followUp && previous ? previous.columns.length > 0 : false;
    const listMode = followUp
      ? prevList && !metricInfo.explicit && newDims.length === 0 && newTime.length === 0
      : this.isListIntent(text);
    const prevFilters: Filters = followUp && previous ? previous.filters : [];
    const filters = this.mergeFilters(prevFilters, newFilters, hasRate, dataset);

    if (listMode) {
      const columns = followUp && previous && prevList ? previous.columns : [...DEFAULT_LIST_COLUMNS[dataset.name]];
      const orderBy: QuerySpec['orderBy'] = [];
      let limit = followUp && previous ? previous.limit : 50;
      let orderOut = followUp && previous ? previous.orderBy : orderBy;
      if (ranking) {
        const numeric = columns.find((c) => getColumn(dataset, c)?.type === 'number');
        if (numeric) orderOut = [{ by: numeric, dir: asc ? 'asc' : 'desc' }];
        limit = topN ?? 10;
        rationale.push(`${asc ? 'Lowest' : 'Highest'} ${limit}`);
      }
      rationale.push('List individual rows');
      return { kind: 'spec', planner: this.name, rationale, spec: { dataset: dataset.name, metrics: [], columns, groupBy: [], filters, orderBy: orderOut, limit } };
    }

    // ---- Aggregate mode ----
    if (metricInfo.explicit || !followUp || prevMetrics.length === 0) rationale.push(...metricInfo.notes);
    const prevGroups: GroupBy = followUp && previous && !prevList ? previous.groupBy : [];
    const time = newTime[0] ?? prevGroups.find((g) => g.grain);
    const dims = newDims.length > 0 ? newDims : prevGroups.filter((g) => !g.grain);
    const groupBy: GroupBy = [...(time ? [time] : []), ...dims].slice(0, 2);
    if (newTime.length) rationale.push(`Group by ${grain}`);
    for (const d of newDims) rationale.push(`Group by ${getColumn(dataset, d.column)?.label ?? d.column}`);

    const firstMetric = metrics[0];
    const timeGroup = groupBy.find((g) => g.grain);
    let orderBy: QuerySpec['orderBy'] = [];
    let limit = 50;
    if (firstMetric && groupBy.length > 0 && !timeGroup && ranking) {
      const alias = metricAlias(firstMetric.fn, firstMetric.column, firstMetric.value);
      orderBy = [{ by: alias, dir: asc ? 'asc' : 'desc' }];
      limit = topN ?? 10;
      rationale.push(`${asc ? 'Lowest' : 'Highest'} ${limit} by ${alias}`);
    } else if (timeGroup) {
      limit = 100;
      orderBy = [{ by: groupAlias(timeGroup.column, timeGroup.grain), dir: 'asc' }];
    } else if (followUp && previous && sameJson(metrics, previous.metrics) && sameJson(groupBy, previous.groupBy)) {
      orderBy = previous.orderBy;
      limit = previous.limit;
    }

    return { kind: 'spec', planner: this.name, rationale, spec: { dataset: dataset.name, metrics, columns: [], groupBy, filters, orderBy, limit } };
  }

  private mergeFilters(prev: Filters, next: Filters, hasRate: boolean, dataset: DatasetDef): Filters {
    const replaced = new Set(next.map((f) => f.column));
    const kept = prev.filter((f) => !replaced.has(f.column) && !(hasRate && f.column === 'status'));
    void dataset;
    return [...kept, ...next];
  }

  private valueMentioned(text: string, column: string, value: string): boolean {
    // "Branch" is both a channel and an everyday word; only treat it as the channel when clearly meant.
    if (column === 'channel' && value === 'Branch') return /\b(branch channel|via branch|through branch|using branch)\b/.test(text);
    return new RegExp(`\\b${value.toLowerCase().replace(/ /g, '\\s')}s?\\b`).test(text);
  }

  private isListIntent(text: string): boolean {
    if (AGGREGATE_WORDS.test(text)) return false;
    if (/\b(list|all|who)\b/.test(text)) return true;
    if (/^(which|what) (customers?|applications?|transactions?)\b/.test(text)) return true;
    if (/^(show|display|give me|get|find)( me)?( all)?( the)?( \w+ \w+| latest| recent)? ?(customers?|applications?|transactions?)\b/.test(text)) return true;
    return RANK_WORDS.test(text) && /\b(customers|applications|transactions)\b/.test(text);
  }

  private pickDataset(text: string): DatasetDef | undefined {
    let best: { name: DatasetName; score: number } | undefined;
    for (const d of CATALOG) {
      const score = (DATASET_KEYWORDS[d.name] ?? []).reduce((s, [re, w]) => s + (re.test(text) ? w : 0), 0);
      if (score >= 2 && (!best || score > best.score)) best = { name: d.name, score };
    }
    return best ? getDataset(best.name) : undefined;
  }

  private pickMetrics(text: string, dataset: DatasetDef): { metrics: Metrics; explicit: boolean; notes: string[] } {
    if (dataset.name === 'applications') {
      const rate = text.match(/\b(rejection|rejected|approval|approved|pending)\s+(rate|rates|ratio|percentage)\b|\b(%|percent|percentage) (rejected|approved|pending)\b/);
      if (rate) {
        const word = rate[1] ?? rate[4] ?? '';
        const value = word.startsWith('rej') ? 'Rejected' : word.startsWith('app') ? 'Approved' : 'Pending';
        return { metrics: [{ fn: 'rate', column: 'status', value }], explicit: true, notes: [`Metric: ${value} rate (%)`] };
      }
    }
    const measureFor: Record<DatasetName, string> = { applications: 'amount_requested', transactions: 'amount', customers: 'balance' };
    const column = /\b(processing|turnaround|days)\b/.test(text) && dataset.name === 'applications' ? 'processing_days' : measureFor[dataset.name];
    if (/\b(average|avg|mean)\b/.test(text)) return { metrics: [{ fn: 'avg', column }], explicit: true, notes: [`Metric: average ${column}`] };
    if (/\b(total|sum|value|amount|worth|spend|spent|spending)\b/.test(text)) {
      return { metrics: [{ fn: 'sum', column }], explicit: true, notes: [`Metric: total ${column}`] };
    }
    if (/\b(how many|number of|count)\b/.test(text)) return { metrics: [{ fn: 'count' }], explicit: true, notes: ['Metric: count'] };
    return { metrics: [{ fn: 'count' }], explicit: false, notes: ['Metric: count'] };
  }

  private addDateFilters(text: string, dataset: DatasetDef, filters: Filters, rationale: string[]): void {
    const dateCol = dataset.dateColumn;
    if (!dateCol) return;
    const now = this.now();
    const y = now.getUTCFullYear();
    const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

    const monthYear = text.match(new RegExp(`\\b(${MONTHS.join('|')})\\s+(20\\d{2})\\b`));
    const lastN = text.match(/\blast\s+(\d+|[a-z]+)\s+(months?|days?|weeks?)\b/);
    const year = text.match(/\b(?:in|during|for|of)\s+(20\d{2})\b/) ?? text.match(/\b(20\d{2})\b/);

    if (monthYear?.[1] && monthYear[2]) {
      const m = MONTHS.indexOf(monthYear[1]) + 1;
      const yr = Number(monthYear[2]);
      const last = new Date(Date.UTC(yr, m, 0)).getUTCDate();
      filters.push({ column: dateCol, op: 'between', value: [`${yr}-${pad(m)}-01`, `${yr}-${pad(m)}-${pad(last)}`] });
      rationale.push(`Filter: ${monthYear[1]} ${yr}`);
    } else if (lastN?.[1] && lastN[2]) {
      const n = wordToNumber(lastN[1]);
      if (n && n > 0 && n <= 120) {
        const from = new Date(now);
        if (lastN[2].startsWith('month')) from.setUTCMonth(from.getUTCMonth() - n);
        else from.setUTCDate(from.getUTCDate() - n * (lastN[2].startsWith('week') ? 7 : 1));
        filters.push({ column: dateCol, op: 'gte', value: iso(from) });
        rationale.push(`Filter: last ${n} ${lastN[2]}`);
      }
    } else if (/\bthis year\b|\byear to date\b|\bytd\b/.test(text)) {
      filters.push({ column: dateCol, op: 'between', value: [`${y}-01-01`, `${y}-12-31`] });
      rationale.push(`Filter: ${y}`);
    } else if (/\blast year\b/.test(text)) {
      filters.push({ column: dateCol, op: 'between', value: [`${y - 1}-01-01`, `${y - 1}-12-31`] });
      rationale.push(`Filter: ${y - 1}`);
    } else if (year?.[1]) {
      filters.push({ column: dateCol, op: 'between', value: [`${year[1]}-01-01`, `${year[1]}-12-31`] });
      rationale.push(`Filter: ${year[1]}`);
    }
  }
}
