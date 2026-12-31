import { describe, expect, it } from 'vitest';
import { clusterMonitorsFirst, countOnce, isClusterMonitor, isVpcMonitor, nameClusters } from './count-once';
import type { FlowEdge } from './types';

const row = (over: Partial<FlowEdge> = {}): FlowEdge => ({
  edgeHash: 'e1', monitor: 'nfm-eks-demo', metric: 'DATA_TRANSFERRED', category: 'INTER_AZ',
  bucket: '2026-12-30T10:00:00Z', value: 100, unit: 'Bytes', a: {}, b: {}, ...over,
});

describe('countOnce', () => {
  it('keeps one row of a flow that two monitors report', () => {
    const cluster = row();
    const vpc = row({ monitor: 'nfm-vpc-all' });
    expect(countOnce([cluster, vpc])).toEqual([cluster]);
  });

  it('keeps the larger value and the first monitor when the reports differ', () => {
    const vpc = row({ monitor: 'nfm-vpc-all', value: 140 });
    expect(countOnce([row(), vpc])).toEqual([row({ value: 140 })]);
    expect(countOnce([vpc, row()])).toEqual([vpc]);
  });

  it('keeps rows apart that differ in bucket, metric, category or edge', () => {
    const rows = [row(), row({ bucket: '2026-12-30T10:05:00Z' }), row({ metric: 'TIMEOUTS' }),
      row({ category: 'INTRA_AZ' }), row({ edgeHash: 'e2' })];
    expect(countOnce(rows)).toEqual(rows);
  });

  it('keeps the order and does not change its input', () => {
    const rows = [row({ edgeHash: 'e2' }), row(), row({ monitor: 'nfm-vpc-all', value: 200 }), row({ edgeHash: 'e3' })];
    const before = structuredClone(rows);
    expect(countOnce(rows).map((f) => [f.edgeHash, f.value])).toEqual([['e2', 100], ['e1', 200], ['e3', 100]]);
    expect(rows).toEqual(before);
  });

  it('answers an empty list with an empty list', () => {
    expect(countOnce([])).toEqual([]);
  });
});

describe('countOnce over several clusters', () => {
  const clusterOf = (monitor: string) => ({ 'nfm-eks-one': 'one', 'nfm-eks-two': 'two' })[monitor];
  const pod = (ip: string) => ({ ip, podNamespace: 'db', podName: 'store-0', serviceName: 'store' });
  const one = row({ monitor: 'nfm-eks-one', a: pod('10.1.0.1'), b: { ip: '10.1.0.9' } });
  const two = row({ monitor: 'nfm-eks-two', a: pod('10.2.0.1'), b: { ip: '10.2.0.9' }, value: 40 });
  const summary = (flows: FlowEdge[]) => flows.map((f) => [f.a.cluster, f.b.cluster, f.value]);

  it('keeps pods of the same name apart and puts the cluster on the named end', () => {
    const rows = [one, two];
    const before = structuredClone(rows);
    expect(summary(countOnce(rows, clusterOf))).toEqual([['one', undefined, 100], ['two', undefined, 40]]);
    expect(rows).toEqual(before);
  });

  it('adds the report of the VPC monitor to the cluster with its addresses', () => {
    const vpc = { ...two, monitor: 'nfm-vpc-all', value: 55 };
    expect(summary(countOnce([one, two, vpc], clusterOf))).toEqual([['one', undefined, 100], ['two', undefined, 55]]);
    // The addresses of a pod that was replaced differ: still the same flow.
    const moved = { ...one, monitor: 'nfm-vpc-all', a: pod('10.1.0.77'), value: 120 };
    expect(summary(countOnce([one, moved], clusterOf))).toEqual([['one', undefined, 120]]);
  });

  it('counts a flow once that two clusters report, by its addresses or because no end has a name', () => {
    expect(summary(countOnce([one, { ...one, monitor: 'nfm-eks-two', value: 130 }], clusterOf))).toEqual([['one', undefined, 130]]);
    const nodes = row({ monitor: 'nfm-eks-one', a: { instanceId: 'i-1', ip: '10.1.0.1' }, b: { instanceId: 'i-2', ip: '10.2.0.1' } });
    expect(countOnce([nodes, { ...nodes, monitor: 'nfm-eks-two', a: { instanceId: 'i-1', ip: '10.1.0.2' }, value: 90 }], clusterOf)).toEqual([nodes]);
  });

  it('names nothing where only the VPC monitor saw the flow', () => {
    const vpc = { ...one, monitor: 'nfm-vpc-all' };
    expect(countOnce([vpc], clusterOf)).toEqual([vpc]);
  });

  it('shares the named end, as the rows in memory share theirs', () => {
    const [x, y] = countOnce([one, { ...one, metric: 'TIMEOUTS' }], clusterOf);
    expect(x.a).toBe(y.a);
  });
});

describe('monitor names', () => {
  it('tells the monitor of one cluster from the one of all VPCs', () => {
    expect(['nfm-eks-demo', 'nfm-eks-', 'nfm-vpc-all', 'other'].map(isClusterMonitor)).toEqual([true, false, false, false]);
    expect(['nfm-eks-demo', 'nfm-vpc-all', 'other'].map(isVpcMonitor)).toEqual([false, true, false]);
  });

  it('puts cluster monitors first, so that an equal report keeps its cluster', () => {
    expect(clusterMonitorsFirst(['nfm-vpc-all', 'nfm-eks-b', 'other', 'nfm-eks-a']))
      .toEqual(['nfm-eks-b', 'nfm-eks-a', 'nfm-vpc-all', 'other']);
  });
});

describe('nameClusters', () => {
  it('puts the cluster of each report on its named ends and keeps every row', () => {
    const clusterOf = (monitor: string) => (monitor === 'nfm-vpc-all' ? undefined : monitor.slice('nfm-eks-'.length));
    const pod = { podName: 'api-1', podNamespace: 'shop' };
    const rows = [row({ a: pod, b: { ip: '10.0.0.2' } }), row({ monitor: 'nfm-vpc-all', a: pod })];
    const before = structuredClone(rows);
    expect(nameClusters(rows, clusterOf)).toEqual([{ ...rows[0], a: { ...pod, cluster: 'demo' } }, rows[1]]);
    expect(rows).toEqual(before);
  });
});
