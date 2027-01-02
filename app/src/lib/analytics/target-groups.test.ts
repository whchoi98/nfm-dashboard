import { describe, expect, it } from 'vitest';
import type { FlowEdge } from '../types';
import type { Anomaly } from './anomalies';
import { anomalyTargets, clustersByKey, groupByCluster } from './target-groups';

const flow = (monitor: string, a: FlowEdge['a'], b: FlowEdge['b']): FlowEdge =>
  ({ edgeHash: 'h', monitor, metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ', bucket: 'b0', value: 1, unit: '', a, b });
const clusterOf = (monitor: string) => ({ 'nfm-eks-blue': 'blue', 'nfm-eks-green': 'green' })[monitor];

describe('clustersByKey', () => {
  it('takes the cluster of the name, else that of the monitor that saw the flow', () => {
    const found = clustersByKey([
      flow('nfm-eks-blue', { serviceName: 'cart', cluster: 'blue' }, { ip: '10.0.0.1' }),
      flow('nfm-eks-green', { serviceName: 'pay', cluster: 'green' }, { ip: '10.0.0.1' }),
      flow('nfm-vpc-all', { ip: '10.0.0.2' }, { ip: '10.0.0.3' }),
    ], (e) => e.serviceName ?? e.ip, clusterOf);
    expect(Object.fromEntries(found)).toEqual({ cart: ['blue'], pay: ['green'], '10.0.0.1': ['blue', 'green'] });
  });
});

describe('groupByCluster', () => {
  it('has one group per cluster, one for several and one for none, in the order of the list', () => {
    const items = [
      { id: 1, clusters: ['green'] }, { id: 2, clusters: ['blue', 'green'] }, { id: 3, clusters: ['blue'] },
      { id: 4 }, { id: 5, clusters: ['green'] },
    ];
    expect(groupByCluster(items).map((g) => [g.key, g.cluster, g.items.map((i) => i.id)])).toEqual([
      ['cluster:green', 'green', [1, 5]], ['several', null, [2]], ['cluster:blue', 'blue', [3]], ['unknown', null, [4]],
    ]);
  });
});

describe('anomalyTargets', () => {
  const anomaly = (key: string, kind: Anomaly['kind'], severity: Anomaly['severity'], clusters?: string[]): Anomaly => ({
    key, label: `${key}!`, kind, metric: 'RETRANSMISSIONS', value: 20, baseline: 10, severity, ...(clusters ? { clusters } : {}) });

  it('is one row per target with all its signals and the worst severity', () => {
    const rows = anomalyTargets([anomaly('a', 'retrans', 'critical', ['blue']), anomaly('b', 'timeout', 'warn'), anomaly('a', 'spike', 'warn', ['blue'])]);
    expect(rows.map((r) => [r.key, r.label, r.severity, r.clusters, r.anomalies.map((a) => a.kind)])).toEqual([
      ['a', 'a!', 'critical', ['blue'], ['retrans', 'spike']], ['b', 'b!', 'warn', undefined, ['timeout']],
    ]);
  });
});
