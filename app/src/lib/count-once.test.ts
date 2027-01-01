import { describe, expect, it } from 'vitest';
import { clusterMonitorsFirst, countOnce, isClusterMonitor, isVpcMonitor, knownClusters, nameClusters } from './count-once';
import type { EndpointInfo, FlowEdge } from './types';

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

describe('a flow between two clusters', () => {
  const clusterOf = (monitor: string) => ({ 'nfm-eks-one': 'one', 'nfm-eks-two': 'two' })[monitor];
  const cart = { ip: '10.1.0.1', vpcId: 'vpc-1', instanceId: 'i-1', podNamespace: 'shop', podName: 'cart-1' };
  const api = { ip: '10.2.0.1', vpcId: 'vpc-2', instanceId: 'i-2', podNamespace: 'pay', podName: 'api-1' };
  const bare = ({ ip, vpcId, instanceId }: EndpointInfo): EndpointInfo => ({ ip, vpcId, instanceId });
  // Each monitor names only the pods of its own cluster, and an edge starts with the end that has no name.
  const shared = { category: 'INTER_VPC' as const, targetPort: 8080 };
  const one = row({ ...shared, edgeHash: 'h1', monitor: 'nfm-eks-one', a: bare(api), b: cart });
  const two = row({ ...shared, edgeHash: 'h2', monitor: 'nfm-eks-two', a: bare(cart), b: api, value: 130 });
  const merged = { ...one, value: 130, a: { ...api, cluster: 'two' }, b: { ...cart, cluster: 'one' } };

  it('is counted once, with the names that each of them knows', () => {
    const rows = [one, two];
    const before = structuredClone(rows);
    expect(countOnce(rows, clusterOf)).toEqual([merged]);
    expect(rows).toEqual(before);
  });

  it('takes the reports of the VPC monitor along, whichever names they have', () => {
    const vpc = (over: Partial<FlowEdge>) => ({ ...one, monitor: 'nfm-vpc-all', value: 150, ...over });
    for (const seen of [vpc({}), vpc({ edgeHash: 'h2', a: bare(cart), b: api }), vpc({ edgeHash: 'h3', a: api, b: cart })]) {
      expect(countOnce([one, two, seen], clusterOf)).toEqual([{ ...merged, value: 150 }]);
    }
    // It does not say whose pod it names, so an end that no cluster has named keeps its address.
    expect(countOnce([one, vpc({ edgeHash: 'h3', a: api, b: cart })], clusterOf)).toEqual([{ ...one, value: 150, b: { ...cart, cluster: 'one' } }]);
  });

  it('is another flow with another port, VPC or pod at the same addresses', () => {
    for (const other of [{ targetPort: 9090 }, { category: 'INTER_AZ' as const }, { bucket: '2026-12-30T10:05:00Z' }, { metric: 'TIMEOUTS' as const },
      { a: { ...bare(cart), vpcId: 'vpc-9' } }, { a: { ...cart, podName: 'mail-1' } }, { a: {}, b: {} }]) {
      expect(countOnce([one, { ...two, ...other }], clusterOf)).toHaveLength(2);
    }
  });

  it('keeps two flows of one monitor, as their names differ', () => {
    expect(countOnce([one, { ...one, edgeHash: 'h4', b: bare(cart) }], clusterOf)).toHaveLength(2);
  });

  it('is not looked for while one cluster is collected', () => {
    expect(countOnce([one, two])).toEqual([one, two]);
  });

  it('tells pods of the same name and address in two VPCs apart', () => {
    const here = row({ edgeHash: 'e', monitor: 'nfm-eks-one', a: { ip: '10.0.0.9', vpcId: 'vpc-1' }, b: { ...cart, ip: '10.0.0.1' } });
    const there = { ...here, monitor: 'nfm-eks-two', a: { ip: '10.0.0.9', vpcId: 'vpc-2' }, b: { ...cart, ip: '10.0.0.1', vpcId: 'vpc-2' }, value: 7 };
    expect(countOnce([here, there, { ...there, monitor: 'nfm-vpc-all', value: 9 }], clusterOf).map((f) => [f.b.cluster, f.value])).toEqual([['one', 100], ['two', 9]]);
  });
});

describe('knownClusters', () => {
  const cart = { ip: '10.1.0.1', vpcId: 'vpc-1', podNamespace: 'shop', podName: 'cart-1', serviceName: 'cart' };
  const node = { ip: '10.1.0.9' };
  const inOne = row({ a: node, b: { ...cart, cluster: 'one' } });
  const bare = row({ monitor: 'nfm-vpc-all', bucket: '2026-12-30T10:05:00Z', a: node, b: cart });

  it('gives a name its cluster when another bucket of any of the windows knows the pod', () => {
    const before = structuredClone(bare);
    expect(knownClusters([[inOne], [bare]])).toEqual([[inOne], [{ ...bare, b: inOne.b }]]);
    expect(bare).toEqual(before);
  });

  it('leaves a name alone that is not known, or known in two clusters', () => {
    const other = { ...bare, b: { ...cart, ip: '10.1.0.2' } };
    const inTwo = { ...inOne, b: { ...cart, cluster: 'two' } };
    expect(knownClusters([[inOne, other]])).toEqual([[inOne, other]]);
    expect(knownClusters([[inOne, inTwo, bare]])).toEqual([[inOne, inTwo, bare]]);
  });

  it('gives back the same rows when every name has its cluster', () => {
    const rows = [inOne, row({ a: node, b: node })];
    expect(knownClusters([rows])[0]).toBe(rows);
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
