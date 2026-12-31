import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as athena from '../athena';
import { getNfmMetrics } from '../cw-metrics';
import { forgetReports, loadReport } from './load';
import { parsePeriod } from './period';

vi.mock('../athena', async (original) => ({ ...(await original<typeof athena>()), runSql: vi.fn() }));
vi.mock('../cw-metrics', () => ({ getNfmMetrics: vi.fn() }));

const NOW = Date.parse('2026-12-31T03:00:00Z');
const week = parsePeriod({ type: 'week', from: '2026-12-21' }, NOW);
const runSql = vi.mocked(athena.runSql);
const metrics = vi.mocked(getNfmMetrics);

/** The query by its last columns, so that the tests do not depend on an order. */
const kindOf = (sql: string) =>
  (sql.includes("'gap'") ? 'coverage' : sql.includes('UNNEST(names)') ? 'namespaces' : sql.includes('addresses') ? 'pairs' : 'daily');
const ANSWERS: Record<string, string[][]> = {
  coverage: [['day', '2026-12-21', '288', '']],
  daily: [['2026-12-21', 'INTER_AZ', '1e9', '30', '0']],
  namespaces: [['shop', '1e9', '30', '0', '0', '0', '0']],
  pairs: [['w:shop/a', 'w:shop/b', '1e9', '30', '0', '1e9', '0', '0', '0', '0', '2026-12-27|1e9|30|0|0|||0|9']],
};
const answer = (sql: string) => ({ columns: [], rows: ANSWERS[kindOf(sql)], scannedBytes: 0, queryId: 'q' });

beforeEach(() => {
  forgetReports();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  runSql.mockImplementation(async (sql) => answer(sql));
  metrics.mockResolvedValue({});
});

describe('loadReport', () => {
  it('asks for everything at the same time and lets Athena reuse its answers for a week', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    runSql.mockImplementation(async (sql) => { await gate; return answer(sql); });
    const report = loadReport(week, null);
    await vi.waitFor(() => expect(runSql).toHaveBeenCalledTimes(5));
    expect(metrics).toHaveBeenCalledTimes(1);
    release();
    await report;
    expect(runSql.mock.calls.map(([sql]) => kindOf(sql)).sort()).toEqual(['coverage', 'daily', 'namespaces', 'pairs', 'pairs']);
    expect(runSql.mock.calls.every(([, options]) => options?.reuseMinutes === 10_080)).toBe(true);
    // Hours of both periods, up to the end of the last day.
    expect(metrics).toHaveBeenCalledWith(14 * 1440, { periodSeconds: 3600, now: Date.parse('2026-12-27T15:00:00Z'), whole: true });
  });

  it('puts the parts together', async () => {
    const r = await loadReport(week, null);
    expect(r).toMatchObject({
      period: week, namespace: null, daily: { totals: { current: { bytes: 1e9 } } }, namespaces: { options: ['shop'] },
      pairs: { count: 1 }, actions: { problemCount: 1, problems: [{ a: 'w:shop/a', kinds: ['retransmissions'] }], changes: [] },
      coverage: { buckets: { current: { received: 288, expected: 2016 } } },
    });
    expect(Math.abs(r.madeAt - Date.now())).toBeLessThan(5000);
  });

  it('keeps an answer, for readers who come at the same time too', async () => {
    const [first, second] = await Promise.all([loadReport(week, null), loadReport(week, null)]);
    const third = await loadReport(week, null);
    expect([second, third]).toEqual([first, first]);
    expect(runSql).toHaveBeenCalledTimes(5);
    await loadReport(week, 'shop');
    expect(runSql).toHaveBeenCalledTimes(10);
  });

  it.each([
    ['daily', ['daily']], ['coverage', ['coverage']], ['namespaces', ['namespaces']], ['pairs', ['pairs', 'actions']],
  ])('a failed %s query leaves the other parts and is asked again', async (kind, missing) => {
    runSql.mockImplementation(async (sql) => {
      if (kindOf(sql) === kind) throw new Error('athena query failed');
      return answer(sql);
    });
    const r = await loadReport(week, null);
    const parts = ['coverage', 'daily', 'namespaces', 'pairs', 'actions', 'cloudwatch'] as const;
    expect(parts.filter((p) => r[p] === null)).toEqual(missing);
    runSql.mockImplementation(async (sql) => answer(sql));
    expect(parts.filter((p) => r[p] !== null).length).toBeGreaterThan(3);
    const again = await loadReport(week, null);
    expect(parts.filter((p) => again[p] === null)).toEqual([]);
  });

  it('CloudWatch has no values per namespace, and a failure of it is only its own', async () => {
    expect((await loadReport(week, 'shop')).cloudwatch).toBe('scoped');
    expect(metrics).not.toHaveBeenCalled();
    metrics.mockRejectedValue(new Error('throttled'));
    const r = await loadReport(week, null);
    expect([r.cloudwatch, r.daily === null]).toEqual([null, false]);
  });

  it('without a prior period there is one query less', async () => {
    const r = await loadReport(parsePeriod({ type: 'week', from: '2026-07-13' }, NOW), null);
    expect(runSql).toHaveBeenCalledTimes(4);
    expect(r.pairs?.traffic[0].prior).toBeNull();
  });

  it('keeps the 40 answers that were read last', async () => {
    const ns = (i: number) => `n${i}`;
    for (let i = 0; i < 40; i++) await loadReport(week, ns(i));
    await loadReport(week, ns(0));
    await loadReport(week, 'one-more'); // n1 is now the oldest
    runSql.mockClear();
    await loadReport(week, ns(0));
    expect(runSql).not.toHaveBeenCalled();
    await loadReport(week, ns(1));
    expect(runSql).toHaveBeenCalled();
  });
});
