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

  // Only Athena can run these, so the tests hold the parts that were checked against plain queries.
  it('a Korean day starts at 15:00 UTC, and its buckets are counted from there', () => {
    const day = "if(substr(bucket, 12, 2) < '15', substr(bucket, 1, 10), CAST(date_add('day', 1, date(substr(bucket, 1, 10))) AS varchar))";
    for (const sql of [coverageSql(week), dailySql(week, null), pairs]) expect(sql).toContain(day);
    expect(pairs).toContain('((CAST(substr(bucket, 12, 2) AS integer) + 9) % 24) * 12 + CAST(substr(bucket, 15, 2) AS integer) / 5');
  });

  it('a gap is what is missing between two buckets, the ends of the period included', () => {
    const sql = coverageSql(week);
    expect(sql).toContain("SELECT '2026-12-20T14:55:00Z'"); // the last bucket before the period
    expect(sql).toContain("lead(bucket, 1, '2026-12-27T15:00:00Z')"); // the first one after it
    expect(sql).toContain("to_iso8601(at + interval '5' minute), date_diff('minute', at, next) / 5 - 1, to_iso8601(next)");
    expect(sql).toContain("WHERE date_diff('minute', at, next) > 5");
  });

  it('namespaces adds up this period and the prior one apart', () => {
    const sum = (metric: string, when: string) => `sum(if(metric = '${metric}' AND bucket ${when} '2026-12-20T15:00:00Z' AND true, v, 0))`;
    const sql = namespacesSql(week, null);
    for (const [metric, name] of [['DATA_TRANSFERRED', 'b'], ['RETRANSMISSIONS', 'r'], ['TIMEOUTS', 't']]) {
      expect(sql).toContain(`${sum(metric, '>=')} c${name}`);
      expect(sql).toContain(`${sum(metric, '<')} p${name}`);
    }
  });

  it('an end of a pair is its service or workload, else its instance, else its address, else what is outside', () => {
    for (const s of ['a', 'b']) {
      const at = [`WHEN ${s}_svc <> '' THEN 'w:'`, `WHEN ${s}_pod <> '' THEN 'w:'`, `WHEN ${s}_inst <> '' THEN 'i:' || ${s}_inst`,
        `WHEN ${s}_vpc <> '' THEN 'a:' || ${s}_ip`, "WHEN category IN ('AMAZON_S3', 'AMAZON_DYNAMODB', 'INTER_REGION') THEN 'x:' || category",
        `ELSE 'x:UNCLASSIFIED' END ${s}`].map((text) => pairs.indexOf(text));
      expect(at.every((i) => i > 0)).toBe(true);
      expect([...at.slice(0, 4)].sort((x, y) => x - y)).toEqual(at.slice(0, 4));
    }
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
