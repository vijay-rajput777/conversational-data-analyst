import { describe, expect, it } from 'vitest';
import { pivotForChart, toCsv } from './data';

describe('toCsv', () => {
  it('escapes quotes/commas and neutralises formulas', () => {
    const csv = toCsv(
      [{ name: 'a', label: 'Name', type: 'string' }, { name: 'b', label: 'N', type: 'number' }],
      [{ a: 'x,"y"', b: 1 }, { a: '=SUM(A1)', b: null }],
    );
    expect(csv).toBe('Name,N\n"x,""y""",1\n\'=SUM(A1),');
  });
});

describe('pivotForChart', () => {
  it('pivots a second dimension into series and zero-fills gaps', () => {
    const { data, series } = pivotForChart(
      [{ month: '2026-01', segment: 'Retail', count: 5 }, { month: '2026-01', segment: 'SME', count: 2 }, { month: '2026-02', segment: 'Retail', count: 7 }],
      { xKey: 'month', valueKey: 'count', seriesKey: 'segment' },
    );
    expect(series).toEqual(['Retail', 'SME']);
    expect(data).toEqual([{ month: '2026-01', Retail: 5, SME: 2 }, { month: '2026-02', Retail: 7, SME: 0 }]);
  });
});
