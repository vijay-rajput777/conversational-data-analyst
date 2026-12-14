import { describe, expect, it } from 'vitest';
import { compileSpec } from '../src/query/compiler.js';
import { assertSafeSql } from '../src/query/executor.js';
import { validateSpec } from '../src/query/validator.js';
import { querySpecSchema, type QuerySpec } from '../src/types.js';

const base = { dataset: 'applications', metrics: [{ fn: 'count' }], groupBy: [], filters: [], orderBy: [], limit: 10 } as const;
const parse = (o: unknown): QuerySpec => querySpecSchema.parse(o);

describe('validateSpec', () => {
  it('normalises enum casing and default grain', () => {
    const spec = validateSpec(parse({ ...base, groupBy: [{ column: 'submitted_at' }], filters: [{ column: 'segment', op: 'eq', value: 'retail' }] }));
    expect(spec.groupBy[0]?.grain).toBe('month');
    expect(spec.filters[0]?.value).toBe('Retail');
    expect(spec.orderBy[0]).toEqual({ by: 'month', dir: 'asc' });
  });

  it('rejects unknown columns, bad aggregates and bad enum values', () => {
    expect(() => validateSpec(parse({ ...base, groupBy: [{ column: 'password' }] }))).toThrow(/Unknown group-by/);
    expect(() => validateSpec(parse({ ...base, metrics: [{ fn: 'sum', column: 'status' }] }))).toThrow(/numeric/);
    expect(() => validateSpec(parse({ ...base, filters: [{ column: 'status', op: 'eq', value: 'x; DROP TABLE customers' }] }))).toThrow(/Invalid value/);
  });

  it('rejects injection through identifier fields', () => {
    expect(() => validateSpec(parse({ ...base, groupBy: [{ column: 'segment"; DROP TABLE customers; --' }] }))).toThrow();
    expect(() => validateSpec(parse({ ...base, orderBy: [{ by: '1; DROP TABLE x', dir: 'asc' }] }))).toThrow(/Cannot order/);
  });

  it('rejects specs with extra keys such as raw sql', () => {
    expect(querySpecSchema.safeParse({ ...base, sql: 'SELECT * FROM customers' }).success).toBe(false);
  });
});

describe('compileSpec', () => {
  it('binds every value as a parameter', () => {
    const spec = validateSpec(parse({ ...base, filters: [{ column: 'segment', op: 'in', value: ['Retail', 'SME'] }] }));
    const q = compileSpec(spec);
    expect(q.text).toContain('FROM "v_applications"');
    expect(q.text).not.toContain('Retail');
    expect(q.params).toEqual(['Retail', 'SME', 10]);
    expect(() => assertSafeSql(q.text)).not.toThrow();
  });
});

describe('assertSafeSql', () => {
  it.each([
    'DROP TABLE customers',
    'SELECT 1; DROP TABLE customers',
    'SELECT * FROM "customers"',
    'SELECT * FROM "v_customers" UNION SELECT * FROM "sqlite_master"',
    'SELECT * FROM "v_customers" -- x',
    'DELETE FROM "v_customers"',
  ])('blocks %s', (sql) => {
    expect(() => assertSafeSql(sql)).toThrow();
  });
});
