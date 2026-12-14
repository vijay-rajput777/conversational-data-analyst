import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { compileSpec } from '../src/query/compiler.js';
import { validateSpec } from '../src/query/validator.js';
import { querySpecSchema } from '../src/types.js';
import { makeTestContext } from './helpers.js';

const { service, app } = makeTestContext();

describe('row-level listing', () => {
  it('"list all customers" returns individual rows as a table', async () => {
    const { data } = await service.ask('list all customers');
    expect(data.spec.columns.length).toBeGreaterThan(0);
    expect(data.visualization.primary).toBe('table');
    expect(data.result.rowCount).toBe(50);
    expect(data.result.rows[0]).toHaveProperty('customer_name');
    expect(data.sql.text).not.toMatch(/COUNT|GROUP BY/);
  });

  it('"Which customers have high risk?" lists only high-risk customers', async () => {
    const { data } = await service.ask('Which customers have high risk?');
    expect(data.result.rowCount).toBeGreaterThan(0);
    expect((data.result.rows as Array<{ risk_rating: string }>).every((r) => r.risk_rating === 'High')).toBe(true);
  });

  it('"top 5 customers" lists 5 rows ordered by balance desc', async () => {
    const { data } = await service.ask('top 5 customers');
    const bal = (data.result.rows as Array<{ balance: number }>).map((r) => r.balance);
    expect(bal).toHaveLength(5);
    expect(bal).toEqual([...bal].sort((a, b) => b - a));
  });

  it('aggregate questions are unaffected', async () => {
    const { data } = await service.ask('How many customers by risk rating?');
    expect(data.spec.columns).toEqual([]);
    expect(data.visualization.primary).toBe('bar');
  });

  it('validator rejects mixing list columns with metrics, and unknown columns', () => {
    const base = { dataset: 'customers', filters: [], orderBy: [], limit: 10 };
    expect(() => validateSpec(querySpecSchema.parse({ ...base, columns: ['balance'], metrics: [{ fn: 'count' }] }))).toThrow(/cannot also/);
    expect(() => validateSpec(querySpecSchema.parse({ ...base, columns: ['password'] }))).toThrow(/Unknown column/);
    expect(() => validateSpec(querySpecSchema.parse({ ...base }))).toThrow(/at least one metric/);
  });

  it('list SQL selects only whitelisted columns with bound params', () => {
    const spec = validateSpec(querySpecSchema.parse({ dataset: 'customers', columns: ['customer_name', 'balance'], filters: [{ column: 'segment', op: 'eq', value: 'sme' }], limit: 5 }));
    const q = compileSpec(spec);
    expect(q.text).toBe('SELECT "customer_name", "balance" FROM "v_customers" WHERE "segment" = ? ORDER BY "balance" DESC LIMIT ?');
    expect(q.params).toEqual(['SME', 5]);
  });
});

describe('follow-up questions', () => {
  it('changes the filter of the previous answer', async () => {
    const first = await service.ask('Compare retail and SME onboarding volumes');
    const { data } = await service.ask('what about corporate?', first.data.spec);
    expect(data.dataset).toBe('applications');
    expect(data.spec.filters).toEqual([{ column: 'segment', op: 'eq', value: 'Corporate' }]);
    expect(data.rationale[0]).toMatch(/Follow-up/);
  });

  it('changes the grouping, keeping filters and metric', async () => {
    const first = await service.ask('Which branches have the highest rejection rate?');
    const { data } = await service.ask('now by region', first.data.spec);
    expect(data.spec.metrics).toEqual(first.data.spec.metrics);
    expect(data.spec.groupBy).toEqual([{ column: 'region' }]);
  });

  it('adds a time dimension to an existing grouping', async () => {
    const first = await service.ask('Compare retail and SME onboarding volumes');
    const { data } = await service.ask('and monthly', first.data.spec);
    expect(data.spec.groupBy).toEqual([{ column: 'submitted_at', grain: 'month' }, { column: 'segment' }]);
    expect(data.visualization.primary).toBe('line');
  });

  it('narrows by year and city', async () => {
    const first = await service.ask('Total transaction value by channel');
    const second = await service.ask('for 2026', first.data.spec);
    const third = await service.ask('only in Mumbai', second.data.spec);
    expect(third.data.spec.filters.map((f) => f.column).sort()).toEqual(['city', 'txn_date']);
    expect(third.data.spec.groupBy).toEqual([{ column: 'channel' }]);
  });

  it('a follow-up with no previous answer is rejected helpfully', async () => {
    await expect(service.ask('what about corporate?')).rejects.toMatchObject({ code: 'UNSUPPORTED_QUESTION' });
  });

  it('a follow-up that changes nothing is rejected', async () => {
    const first = await service.ask('Total transaction value by channel');
    await expect(service.ask('what is the weather like', first.data.spec)).rejects.toMatchObject({ code: 'UNSUPPORTED_QUESTION' });
  });

  it('a new question with its own dataset ignores the previous answer', async () => {
    const first = await service.ask('Total transaction value by channel');
    const { data } = await service.ask('Rejection rate by segment', first.data.spec);
    expect(data.dataset).toBe('applications');
    expect(data.rationale[0]).not.toMatch(/Follow-up/);
  });

  it('works over HTTP and a tampered previousSpec cannot bypass validation', async () => {
    const ok = await request(app).post('/api/query').send({ question: 'Compare retail and SME onboarding volumes' });
    const res = await request(app).post('/api/query').send({ question: 'what about corporate?', previousSpec: ok.body.data.spec });
    expect(res.status).toBe(200);
    const evil = { ...ok.body.data.spec, groupBy: [{ column: 'x"; DROP TABLE customers; --' }] };
    const bad = await request(app).post('/api/query').send({ question: 'what about corporate?', previousSpec: evil });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('INVALID_QUERY_PLAN');
    const injected = await request(app).post('/api/query').send({ question: 'what about corporate?', previousSpec: { ...ok.body.data.spec, sql: 'SELECT 1' } });
    expect(injected.status).toBe(400);
  });
});

describe('units (rupee and percent)', () => {
  it('marks currency and percent columns and prefixes the answer', async () => {
    const money = await service.ask('What is the total transaction value?');
    expect(money.data.result.columns.find((c) => c.name === 'total_amount')?.unit).toBe('currency');
    expect(money.data.answer).toMatch(/₹/);

    const rate = await service.ask('Rejection rate by segment');
    expect(rate.data.result.columns.find((c) => c.name === 'rejected_rate_pct')?.unit).toBe('percent');
    expect(rate.data.answer).toMatch(/%/);

    const count = await service.ask('Number of pending applications');
    expect(count.data.result.columns.find((c) => c.name === 'count')?.unit).toBeUndefined();
    expect(count.data.answer).not.toMatch(/₹/);
  });

  it('keeps non-money numeric measures plain', async () => {
    const { data } = await service.ask('Average processing days by branch');
    expect(data.result.columns.find((c) => c.name === 'avg_processing_days')?.unit).toBeUndefined();
  });
});

describe('regressions', () => {
  it('the word "branch" does not filter the Branch channel', async () => {
    const { data } = await service.ask('Total transaction value by branch');
    expect(data.spec.filters).toEqual([]);
    expect(data.spec.groupBy).toEqual([{ column: 'branch_name' }]);
  });
});
