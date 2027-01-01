// A small invented report for the tests of the texts, the tables and the page.
import { parsePeriod } from './period';
import type { Action, PeriodReport } from './types';

export const NOW = Date.parse('2026-12-31T03:00:00Z');
const counts = (bytes: number, retransmissions = 0, timeouts = 0) => ({ bytes, retransmissions, timeouts });

export const failure: Action = {
  a: 'w:default/kubernetes', b: 'w:shop/agent', addresses: 0, kinds: ['failure', 'retransmissions'], severity: 'critical',
  ended: false, badDays: 7, first: Date.parse('2026-12-20T15:00:00Z'), last: Date.parse('2026-12-27T14:55:00Z'), sinceBefore: true,
  retransRate: 1200.5, timeoutRate: 5000, pods: 4, current: counts(2e9, 2401, 10_000), prior: counts(2e9, 0, 9000), usd: { current: 0.02, prior: 0.02 },
};
export const surge: Action = {
  ...failure, a: 'w:shop/cart', b: 'x:UNCLASSIFIED', addresses: 6, kinds: ['surge', 'cost'], severity: 'info', badDays: 0,
  first: null, last: null, sinceBefore: false, retransRate: null, timeoutRate: null, pods: 0,
  current: counts(9e9), prior: counts(1e9), usd: { current: 0.09, prior: 0.01 },
};

/** Week of 2026-12-21; every part can be replaced. */
export function report(over: Partial<PeriodReport> = {}): PeriodReport {
  const period = over.period ?? parsePeriod({ type: 'week', from: '2026-12-21' }, NOW);
  const day = (from: number, i: number) => `2026-12-${from + i}`;
  return {
    period, namespace: null, cluster: null, madeAt: Date.parse('2026-12-31T01:30:00Z'),
    coverage: {
      buckets: { current: { received: 2016, expected: 2016 }, prior: { received: 2016, expected: 2016 } },
      gaps: [], gapCount: 0, monitors: [{ name: 'monitor-one', received: 2016 }],
    },
    daily: {
      days: {
        current: Array.from({ length: 7 }, (_, i) => ({ day: day(21, i), counts: i === 3 ? null : counts(1e9 * (i + 1), 10, i) })),
        prior: Array.from({ length: 7 }, (_, i) => ({ day: day(14, i), counts: counts(3e9, 5, 0) })),
      },
      totals: { current: counts(24e9, 60, 17), prior: counts(21e9, 35, 0) },
      categories: [
        { category: 'INTRA_AZ', current: counts(14e9), prior: counts(14e9) },
        { category: 'INTER_AZ', current: counts(10e9), prior: counts(7e9) },
      ],
    },
    namespaces: {
      top: [
        { namespace: 'shop', current: counts(20e9, 40, 10), prior: counts(10e9) },
        { namespace: '', current: counts(4e9, 20, 7), prior: counts(0) },
      ],
      count: 2, options: ['default', 'shop'],
    },
    pairs: {
      count: 12,
      traffic: [{ a: 'w:shop/cart', b: 'w:shop/db', addresses: 0, billedBytes: 12e9, current: counts(12_345_678_901, 3), prior: counts(1e9), usd: { current: 0.12345, prior: 0 }, billedCategory: 'INTER_AZ' }],
      retransmissions: [{ a: 'i:i-1', b: 'x:UNCLASSIFIED', addresses: 6, billedBytes: 0, current: counts(1e9, 50), prior: counts(1e9, 40), usd: { current: 0, prior: 0 }, billedCategory: null }],
      timeouts: [],
      cost: [{ a: 'w:shop/cart', b: 'w:shop/db', addresses: 0, billedBytes: 12e9, current: counts(12_345_678_901, 3), prior: counts(1e9), usd: { current: 0.12345, prior: 0 }, billedCategory: 'INTER_AZ' }],
    },
    actions: { problems: [failure], problemCount: 1, changes: [surge], changeCount: 1 },
    cloudwatch: {
      rttP50: { current: 25.4, prior: 26 }, rttP95: { current: 30, prior: 30 }, degradedHours: { current: 0, prior: 2 },
    },
    ...over,
  };
}
