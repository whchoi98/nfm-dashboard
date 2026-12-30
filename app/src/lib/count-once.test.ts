import { describe, expect, it } from 'vitest';
import { clusterMonitorsFirst, countOnce, isClusterMonitor, isVpcMonitor } from './count-once';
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
