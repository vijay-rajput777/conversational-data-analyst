import { describe, expect, it } from 'vitest';
import { BRANCH_NAMES, CITIES } from '../src/catalog/catalog.js';
import { makeTestContext } from './helpers.js';

describe('city / branch filters', () => {
  const { db, service } = makeTestContext();

  it('catalog branch and city lists match the seeded data', () => {
    const rows = db.prepare('SELECT name, city FROM branches ORDER BY id').all() as Array<{ name: string; city: string }>;
    expect(rows.map((r) => r.name)).toEqual([...BRANCH_NAMES]);
    expect(rows.map((r) => r.city)).toEqual([...CITIES]);
  });

  it('applies a city filter instead of ignoring it', async () => {
    const { data } = await service.ask('Show the top five customers by transaction value in Mumbai');
    expect(data.spec.filters).toContainEqual({ column: 'city', op: 'eq', value: 'Mumbai' });
    expect(data.sql.params).toContain('Mumbai');
    expect(data.rationale.join(' ')).toMatch(/City = Mumbai/);
  });

  it('applies a branch filter', async () => {
    const { data } = await service.ask('Total transaction value at Pune FC Road');
    expect(data.spec.filters).toContainEqual({ column: 'branch_name', op: 'eq', value: 'Pune FC Road' });
  });
});
