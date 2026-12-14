import { CATALOG, getColumn, getDataset, type DatasetDef } from '../catalog/catalog.js';
import type { DatasetName, PlanResult, QueryPlanner, QuerySpec } from '../types.js';
import { metricAlias, groupAlias } from '../query/validator.js';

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
    [/\bcustomers?\b/, 1], [/\b(how many|number of|count|average|total|show|list|compare|top|which|by)\b/, 1], [/\b(risk|balance|balances)\b/, 3], [/\b(joined|clients?|accounts? holders?)\b/, 2],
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

function wordToNumber(s: string): number | undefined {
  if (/^\d+$/.test(s)) return Number(s);
  return NUMBER_WORDS[s];
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Deterministic natural-language -> QuerySpec planner. Stands in for an LLM so the whole
 * product works offline and is testable. Produces the same declarative spec an LLM would.
 */
export class RuleBasedPlanner implements QueryPlanner {
  readonly name = 'rule-based';
  constructor(private readonly now: () => Date = () => new Date()) {}

  async plan(question: string): Promise<PlanResult> {
    const text = question
      .toLowerCase()
      .replace(/customer segments?/g, 'segment')
      .replace(/[^a-z0-9%\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (/\b(drop|delete|truncate|alter|insert|update|exec|union|pragma|attach)\b/.test(text)) {
      return { kind: 'unsupported', planner: this.name, reason: 'I can only answer read-only analytical questions about the data.' };
    }
    const dataset = this.pickDataset(text);
    if (!dataset) {
      return {
        kind: 'unsupported',
        planner: this.name,
        reason:
          'I could not tell which dataset that question is about. I can answer questions about onboarding applications, transactions, and customers/branches.',
      };
    }

    const rationale: string[] = [`Dataset: ${dataset.label}`];
    const filters: QuerySpec['filters'] = [];
    const groupBy: QuerySpec['groupBy'] = [];

    // Metric
    const metrics = this.pickMetrics(text, dataset, rationale);
    const hasRate = metrics.some((m) => m.fn === 'rate');

    // Enum value mentions -> filters (compare/multiple values also group)
    const mentionedDims = new Set<string>();
    for (const col of dataset.columns) {
      if (!col.values) continue;
      if (hasRate && col.name === 'status') continue;
      const found = col.values.filter((v) => new RegExp(`\\b${v.toLowerCase().replace(/ /g, '\\s')}s?\\b`).test(text));
      // "Business Loan" etc. are products; 'Savings Account' matched whole.
      if (found.length === 0) continue;
      filters.push({ column: col.name, op: found.length === 1 ? 'eq' : 'in', value: found.length === 1 ? (found[0] as string) : found });
      rationale.push(`Filter: ${col.label} ${found.length === 1 ? '=' : 'in'} ${found.join(', ')}`);
      if (found.length > 1 || /\b(compare|comparison|versus|vs)\b/.test(text)) mentionedDims.add(col.name);
    }

    // Time grouping
    const grain = /\b(daily|per day|by day|each day)\b/.test(text)
      ? 'day'
      : /\b(yearly|annual|annually|per year|by year|each year)\b/.test(text)
        ? 'year'
        : /\b(monthly|per month|by month|each month|month over month|trend|over time)\b/.test(text)
          ? 'month'
          : undefined;
    if (grain && dataset.dateColumn) {
      groupBy.push({ column: dataset.dateColumn, grain });
      rationale.push(`Group by ${grain}`);
    }

    // Dimension grouping
    for (const d of DIMENSIONS) {
      if (!d.datasets.includes(dataset.name) || !getColumn(dataset, d.column)) continue;
      if (d.re.test(text)) mentionedDims.add(d.column);
    }
    // Individual customers (e.g. "top 5 customers by transaction value")
    const rankWords = /\b(top|bottom|highest|lowest|largest|biggest|best|worst|most|least|fewest)\b/;
    const wantsCustomers =
      dataset.name !== 'customers' &&
      /\bcustomers?\b/.test(text) &&
      (rankWords.test(text) || /\b(by|per|each) customer\b/.test(text));
    if (wantsCustomers) mentionedDims.add('customer_name');
    if (dataset.name === 'customers' && /\b(top|largest|biggest|highest)\b.*\bcustomers?\b/.test(text) && !mentionedDims.size) {
      mentionedDims.add('customer_name');
    }
    for (const c of mentionedDims) {
      if (groupBy.length >= 2) break;
      if (groupBy.some((g) => g.column === c)) continue;
      groupBy.push({ column: c });
      rationale.push(`Group by ${getColumn(dataset, c)?.label ?? c}`);
    }

    // Date range filters
    this.addDateFilters(text, dataset, filters, rationale);

    // Ranking and limit
    const orderBy: QuerySpec['orderBy'] = [];
    let limit = 50;
    const firstMetric = metrics[0];
    const topMatch = text.match(/\b(top|bottom|first|last)\s+(\d+|[a-z]+)\b/);
    const topN = topMatch?.[2] ? wordToNumber(topMatch[2]) : undefined;
    const asc = /\b(bottom|lowest|least|fewest|smallest|worst)\b/.test(text);
    const desc = /\b(top|highest|most|largest|biggest|best)\b/.test(text);
    if (firstMetric && groupBy.length > 0 && !grain && (asc || desc || topN)) {
      orderBy.push({ by: metricAlias(firstMetric.fn, firstMetric.column, firstMetric.value), dir: asc ? 'asc' : 'desc' });
      limit = topN ?? 10;
      rationale.push(`${asc ? 'Lowest' : 'Highest'} ${limit} by ${metricAlias(firstMetric.fn, firstMetric.column, firstMetric.value)}`);
    } else if (grain) {
      limit = 100;
      const timeGroup = groupBy.find((g) => g.grain);
      if (timeGroup) orderBy.push({ by: groupAlias(timeGroup.column, timeGroup.grain), dir: 'asc' });
    }

    const spec: QuerySpec = { dataset: dataset.name, metrics, groupBy, filters, orderBy, limit };
    return { kind: 'spec', spec, rationale, planner: this.name };
  }

  private pickDataset(text: string): DatasetDef | undefined {
    let best: { name: DatasetName; score: number } | undefined;
    for (const d of CATALOG) {
      const score = (DATASET_KEYWORDS[d.name] ?? []).reduce((s, [re, w]) => s + (re.test(text) ? w : 0), 0);
      if (score >= 2 && (!best || score > best.score)) best = { name: d.name, score };
    }
    return best ? getDataset(best.name) : undefined;
  }

  private pickMetrics(text: string, dataset: DatasetDef, rationale: string[]): QuerySpec['metrics'] {
    if (dataset.name === 'applications') {
      const rate = text.match(/\b(rejection|rejected|approval|approved|pending)\s+(rate|ratio|percentage)\b|\b(%|percent|percentage) (rejected|approved|pending)\b/);
      if (rate) {
        const word = rate[1] ?? rate[4] ?? '';
        const value = word.startsWith('rej') ? 'Rejected' : word.startsWith('app') ? 'Approved' : 'Pending';
        rationale.push(`Metric: ${value} rate (%)`);
        return [{ fn: 'rate', column: 'status', value }];
      }
    }
    const measure = dataset.columns.find((c) => c.type === 'number');
    const measureFor: Record<DatasetName, string> = { applications: 'amount_requested', transactions: 'amount', customers: 'balance' };
    const column = /\b(processing|turnaround|days)\b/.test(text) && dataset.name === 'applications' ? 'processing_days' : measureFor[dataset.name];
    if (!measure) return [{ fn: 'count' }];
    if (/\b(average|avg|mean)\b/.test(text)) {
      rationale.push(`Metric: average ${column}`);
      return [{ fn: 'avg', column }];
    }
    if (/\b(total|sum|value|amount|worth|spend|spent|spending)\b/.test(text) && !/\bamount requested count\b/.test(text)) {
      rationale.push(`Metric: total ${column}`);
      return [{ fn: 'sum', column }];
    }
    rationale.push('Metric: count');
    return [{ fn: 'count' }];
  }

  private addDateFilters(text: string, dataset: DatasetDef, filters: QuerySpec['filters'], rationale: string[]): void {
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
