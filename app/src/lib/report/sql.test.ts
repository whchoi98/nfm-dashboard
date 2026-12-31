import { describe, expect, it } from 'vitest';
import { HistoryValidationError } from '../athena';
import { WORKLOAD_SUFFIXES } from '../topology-map/names';
import { parsePeriod } from './period';
import { coverageSql, dailySql, namespacesSql, pairsSql } from './sql';

const NOW = Date.parse('2026-12-31T03:00:00Z');
const week = parsePeriod({ type: 'week', from: '2026-12-21' }, NOW);
const firstWeek = parsePeriod({ type: 'week', from: '2026-07-13' }, NOW);
const all = [
  ['coverage', coverageSql(week), coverageSql(firstWeek)],
  ['daily', dailySql(week, null), dailySql(firstWeek, null)],
  ['namespaces', namespacesSql(week, null), namespacesSql(firstWeek, null)],
] as const;
const pairs = pairsSql(week, null);

describe('the archive queries of the report', () => {
  it.each(all)('%s reads both periods: UTC partitions around the Korean days, buckets exactly', (_, sql, first) => {
    expect(sql).toContain("dt BETWEEN '2026-12-13' AND '2026-12-27'");
    expect(sql).toContain("bucket >= '2026-12-13T15:00:00Z' AND bucket < '2026-12-27T15:00:00Z'");
    // Without a prior period only the period itself is read.
    expect(first).toContain("dt BETWEEN '2026-07-12' AND '2026-07-19'");
    expect(first).toContain("bucket >= '2026-07-12T15:00:00Z' AND bucket < '2026-07-19T15:00:00Z'");
  });

  it('pairs reads one period, so that both can run at the same time', () => {
    expect(pairs).toContain("dt BETWEEN '2026-12-20' AND '2026-12-27'");
    expect(pairs).toContain("bucket >= '2026-12-20T15:00:00Z' AND bucket < '2026-12-27T15:00:00Z'");
    expect(pairs).not.toContain('2026-12-13');
  });

  it.each([...all.slice(1).map(([name, sql]) => [name, sql]), ['pairs', pairs]])('%s counts a flow of two monitors once, with its largest value', (_, sql) => {
    expect(sql).toMatch(/max\(value\)[\s\S]*?GROUP BY bucket, metric, category, edge_hash/);
  });

  it.each([
    ['daily', dailySql], ['namespaces', namespacesSql], ['pairs', pairsSql],
  ] as const)('%s: a namespace of the link is a checked literal', (_, sql) => {
    expect(sql(week, 'kube-system')).toContain("'kube-system'");
    expect(sql(week, null)).not.toContain('kube-system');
    expect(() => sql(week, "x' OR '1'='1")).toThrow(HistoryValidationError);
  });

  it('names a workload with the rules of the namespace map, in their order', () => {
    const at = WORKLOAD_SUFFIXES.map((s) => pairs.indexOf(`'${s.source}'`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
