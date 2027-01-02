import { describe, expect, it } from 'vitest';
import type { AttentionItem } from './analytics/attention';
import { clusterRows, retransmissionHours, trafficByCluster, type ClusterInput } from './clusters';
import type { NfmSeries } from './cw-metrics';
import { parseMonitorConfig } from './monitors';

const now = Date.parse('2026-12-31T12:07:00Z');
const config = parseMonitorConfig('nfm-vpc-all=,nfm-eks-one=one=nfm-vpc-all,nfm-eks-two=two');
const at = ['2026-12-31T11:55:00Z', '2026-12-31T12:00:00Z'];
const series = (monitor: string, metric: string, values: number[], timestamps = at): Record<string, NfmSeries> =>
  ({ [`${metric}:${monitor}`]: { metric, monitor, timestamps, values } });
const item = (key: string, severity: 'critical' | 'warn', clusters?: string[]): AttentionItem =>
  ({ key, name: key, kind: 'service', namespace: null, severity, magnitude: 1, signals: [], clusters });

const input = (over: Partial<ClusterInput> = {}): ClusterInput => ({
  config, now, hourly: false,
  metrics: {
    ...series('nfm-vpc-all', 'DataTransferred', [1000, 1000]),
    ...series('nfm-eks-one', 'DataTransferred', [100, 300]), ...series('nfm-eks-one', 'Retransmissions', [3, 4]),
    ...series('nfm-eks-one', 'RoundTripTime', [900, 700]),
    ...series('nfm-eks-two', 'DataTransferred', [10, 30]), ...series('nfm-eks-two', 'Timeouts', [1, 1]),
  },
  latest: {},
  seen: [{ monitor: 'nfm-eks-one', bucket: at[1] }, { monitor: 'nfm-eks-one', bucket: at[0] }, { monitor: 'nfm-eks-two', bucket: at[0] }],
  items: [],
  nodes: { one: 8, two: 3 },
  ...over,
});
const rowOf = (name: string, over?: Partial<ClusterInput>) => clusterRows(input(over)).find((r) => r.name === name);

describe('clusterRows', () => {
  it('has the figures of the monitor of each cluster', () => {
    expect(rowOf('one')).toEqual({ name: 'one', state: 'ok', critical: 0, warn: 0, dataTransferred: 200,
      retransmissions: 7, timeouts: null, rtt: 700, nodes: 8, lastSeen: at[1] });
    expect(rowOf('two')).toMatchObject({ dataTransferred: 20, retransmissions: null, timeouts: 2, rtt: null, nodes: 3, lastSeen: at[0] });
  });

  it.each([
    ['ok', '2026-12-31T11:52:00Z'],
    ['late', '2026-12-31T11:51:59Z'],
  ])('is %s with its newest data at %s', (state, bucket) => {
    expect(rowOf('one', { seen: [{ monitor: 'nfm-eks-one', bucket }] })).toMatchObject({ state, lastSeen: bucket });
  });

  it('is empty without any flow in the hour, whatever the other monitors have', () => {
    expect(rowOf('two', { seen: [{ monitor: 'nfm-eks-one', bucket: at[1] }, { monitor: 'nfm-vpc-all', bucket: at[1] }] }))
      .toMatchObject({ state: 'empty', lastSeen: null });
  });

  it('lists a cluster that has nodes and no monitor, but none without nodes', () => {
    const rows = clusterRows(input({ nodes: { one: 8, other: 4, gone: 0 } }));
    expect(rows.map((r) => r.name)).toEqual(['one', 'two', 'other']);
    expect(rows[2]).toEqual({ name: 'other', state: 'uncollected', critical: 0, warn: 0, dataTransferred: null,
      retransmissions: null, timeouts: null, rtt: null, nodes: 4, lastSeen: null });
    expect(rows[1].nodes).toBe(0);
  });

  it('does not know the number of nodes from an older collector', () => {
    expect(rowOf('one', { nodes: null })).toMatchObject({ state: 'ok', nodes: null });
  });

  it('counts an item for each of its clusters, and a degraded monitor for its own', () => {
    const over = {
      items: [item('a', 'critical', ['one']), item('b', 'warn', ['one', 'two']), item('c', 'warn')],
      latest: { ...series('nfm-eks-two', 'HealthIndicator', [0, 1]), ...series('nfm-eks-one', 'HealthIndicator', [1, 0]) },
    };
    expect(rowOf('one', over)).toMatchObject({ critical: 1, warn: 1 });
    expect(rowOf('two', over)).toMatchObject({ critical: 1, warn: 1 });
  });

  it('puts the clusters with problems first, then those with more traffic', () => {
    const names = (over: Partial<ClusterInput>) => clusterRows(input(over)).map((r) => r.name);
    expect(names({})).toEqual(['one', 'two']);
    expect(names({ items: [item('a', 'warn', ['two'])] })).toEqual(['two', 'one']);
    expect(names({ items: [item('a', 'warn', ['two']), item('b', 'critical', ['one'])] })).toEqual(['one', 'two']);
  });
});

describe('trafficByCluster', () => {
  it('has one line per cluster by its name, without the monitor of all VPCs', () => {
    expect(trafficByCluster(input().metrics, config)).toEqual([
      { label: 'one', points: [{ t: at[0], v: 100 }, { t: at[1], v: 300 }] },
      { label: 'two', points: [{ t: at[0], v: 10 }, { t: at[1], v: 30 }] },
    ]);
  });
});

describe('retransmissionHours', () => {
  const hour = (h: number) => new Date(Date.parse('2026-12-31T12:00:00Z') - h * 3_600_000).toISOString();

  it('has the last 168 whole hours, also those that no cluster has', () => {
    const { hours } = retransmissionHours({}, config, now);
    expect([hours.length, hours[0], hours.at(-1)]).toEqual([168, hour(168), hour(1)]);
  });

  it('keeps an hour without a value apart from one without retransmissions', () => {
    const { clusters } = retransmissionHours({
      ...series('nfm-eks-two', 'DataTransferred', [5e9, 2e9, 9e9], [hour(3), hour(1), hour(0)]),
      ...series('nfm-eks-two', 'Retransmissions', [0, 50, 7], [hour(3), hour(1), hour(0)]),
    }, config, now);
    expect(clusters.map((c) => c.name)).toEqual(['one', 'two']);
    expect(clusters[0].retransmissions.every((v) => v === null)).toBe(true);
    expect(clusters[1].retransmissions.slice(-3)).toEqual([0, null, 50]);
    expect(clusters[1].bytes.slice(-3)).toEqual([5e9, null, 2e9]);
  });

  it('does not take traffic without the count for an hour without retransmissions', () => {
    const { clusters } = retransmissionHours(series('nfm-eks-two', 'DataTransferred', [5e9], [hour(1)]), config, now);
    expect(clusters[1].retransmissions.at(-1)).toBeNull();
  });

  it('adds up the monitors of one cluster', () => {
    const two = parseMonitorConfig('a=one,b=one');
    const { clusters } = retransmissionHours({
      ...series('a', 'DataTransferred', [1e9], [hour(1)]), ...series('a', 'Retransmissions', [3], [hour(1)]),
      ...series('b', 'DataTransferred', [2e9], [hour(1)]), ...series('b', 'Retransmissions', [4], [hour(1)]),
    }, two, now);
    expect(clusters).toHaveLength(1);
    expect([clusters[0].retransmissions.at(-1), clusters[0].bytes.at(-1)]).toEqual([7, 3e9]);
  });
});
