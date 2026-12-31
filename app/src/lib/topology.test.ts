// app/src/lib/topology.test.ts
import { it, expect } from 'vitest';
import { resourceKindOf, endpointKind, buildHops, buildMatrix, rankEdges, resolveEdge, filterTopology } from './topology';
import type { FlowEdge, TopologySnapshot } from './types';

it('resourceKindOf maps component types', () => {
  expect(resourceKindOf('TransitGateway')).toBe('tgw');
  expect(resourceKindOf('NetworkInterface')).toBe('eni');
  expect(resourceKindOf('VpcEndpoint')).toBe('vpce');
  expect(resourceKindOf('Amazon CloudWatch Logs')).toBe('awsservice');
  expect(resourceKindOf(undefined)).toBe('other');
});
it('endpointKind prefers pod > instance > subnet > ip', () => {
  expect(endpointKind({ podName:'p', instanceId:'i' })).toBe('pod');
  expect(endpointKind({ instanceId:'i' })).toBe('instance');
  expect(endpointKind({ ip:'1.1.1.1' })).toBe('other');
});
it('buildHops chains endpoint→traversed→endpoint', () => {
  const edge = { edgeHash:'e', a:{ podName:'api-1', podNamespace:'shop', az:'az1' },
    b:{ instanceId:'i-2', az:'az2' }, traversedConstructs:[{ componentType:'TransitGateway', componentId:'tgw-1' }] } as any as FlowEdge;
  const hops = buildHops(edge);
  expect(hops.map(h=>h.kind)).toEqual(['pod','tgw','instance']);
  expect(hops[0].label).toBe('shop/api-1'); expect(hops[1].id).toBe('tgw-1'); expect(hops[2].label).toBe('i-2');
});
it.each([
  ['cluster', ['eks-a', '—'], ['eks-a', 'i-1']],
  ['namespace', ['shop', 'lost'], ['mon', 'shop', 'i-1']],
  ['service', ['shop/api', 'lost'], ['mon/grafana', 'shop/api', 'i-1']],
  ['pod', ['shop/api-7d9f8b6c5d-x2k4p', 'lost'],
    ['mon/grafana-5c6d7b8f9b-zx9cv', 'shop/api-7d9f8b6c5d-q9w8r', 'i-1']],
] as const)('buildMatrix rolls the Pods up to the %s and names everything as people do', (level, rows, cols) => {
  const topo: TopologySnapshot = { generatedAt: '', nodes: [
    { id: 'pod:shop/api-1', kind: 'pod', label: 'api-7d9f8b6c5d-x2k4p', namespace: 'shop', cluster: 'eks-a' },
    { id: 'pod:shop/api-2', kind: 'pod', label: 'api-7d9f8b6c5d-q9w8r', namespace: 'shop', cluster: 'eks-a' },
    { id: 'pod:mon/grafana', kind: 'pod', label: 'grafana-5c6d7b8f9b-zx9cv', namespace: 'mon', cluster: 'eks-a' },
    { id: 'pod:_/lost', kind: 'pod', label: 'lost' },
    { id: 'i:i-1', kind: 'node', label: 'i-1' },
  ], edges: [
    { id: 'e1', source: 'pod:shop/api-1', target: 'pod:mon/grafana', metrics: { DATA_TRANSFERRED: 100 }, category: 'INTER_AZ' },
    { id: 'e2', source: 'pod:shop/api-1', target: 'pod:shop/api-2', metrics: { DATA_TRANSFERRED: 50 }, category: 'INTRA_AZ' },
    { id: 'e3', source: 'pod:_/lost', target: 'i:i-1', metrics: { DATA_TRANSFERRED: 7 }, category: 'INTRA_AZ' },
  ] };
  const matrix = buildMatrix(topo, 'DATA_TRANSFERRED', level);
  expect(matrix.rows).toEqual(rows);
  expect(matrix.cols).toEqual(cols);
  expect(matrix.cells.reduce((sum, c) => sum + c.value, 0)).toBe(157);
});
it('rankEdges desc by metric', () => {
  const topo = { generatedAt:'', nodes:[], edges:[
    { id:'a', source:'x', target:'y', metrics:{ DATA_TRANSFERRED:10 }, category:'INTRA_AZ' },
    { id:'b', source:'x', target:'z', metrics:{ DATA_TRANSFERRED:99 }, category:'INTRA_AZ' } ] } as any;
  expect(rankEdges(topo,'DATA_TRANSFERRED',1)[0].id).toBe('b');
});
it('filterTopology: lenient cluster filter keeps clusterless infra, prunes isolated nodes', () => {
  // Only pod nodes carry `cluster` (collector/src/storage.ts); node/vpc/external don't.
  const topo: TopologySnapshot = { generatedAt:'', nodes:[
    { id:'pod:shop/api', kind:'pod', label:'api', namespace:'shop', cluster:'c1' },
    { id:'pod:shop/db', kind:'pod', label:'db', namespace:'shop', cluster:'c1' },
    { id:'pod:mon/g', kind:'pod', label:'g', namespace:'mon', cluster:'c2' },
    { id:'ext:s3', kind:'external', label:'S3' },          // no cluster, reachable via e3
    { id:'node:i-9', kind:'node', label:'i-9' } ], edges:[ // no cluster AND no edges
    { id:'e1', source:'pod:shop/api', target:'pod:mon/g', metrics:{ DATA_TRANSFERRED:100 }, category:'INTER_AZ' },
    { id:'e2', source:'pod:shop/api', target:'pod:shop/db', metrics:{ DATA_TRANSFERRED:50 }, category:'INTRA_AZ' },
    { id:'e3', source:'pod:shop/api', target:'ext:s3', metrics:{ DATA_TRANSFERRED:10 }, category:'AMAZON_S3' } ] };
  // no filter → same reference, no pruning (node:i-9 stays)
  expect(filterTopology(topo, '', '')).toBe(topo);

  const byCluster = filterTopology(topo, 'c1', '');
  // lenient: clusterless ext:s3 kept (connected via e3); c2 pod dropped; edgeless node:i-9 pruned
  expect(byCluster.nodes.map(n=>n.id).sort()).toEqual(['ext:s3','pod:shop/api','pod:shop/db']);
  expect(byCluster.edges.map(e=>e.id)).toEqual(['e2','e3']); // e1 crosses into c2 → dropped

  const byCategory = filterTopology(topo, '', 'INTER_AZ');
  expect(byCategory.edges.map(e=>e.id)).toEqual(['e1']);
  // nodes without a surviving INTER_AZ edge are pruned
  expect(byCategory.nodes.map(n=>n.id).sort()).toEqual(['pod:mon/g','pod:shop/api']);

  const combined = filterTopology(topo, 'c1', 'AMAZON_S3');
  expect(combined.edges.map(e=>e.id)).toEqual(['e3']);
  expect(combined.nodes.map(n=>n.id).sort()).toEqual(['ext:s3','pod:shop/api']);
  expect(filterTopology(topo, 'c1', 'INTER_AZ').edges).toHaveLength(0); // e1's target left c1
});
it('resolveEdge picks the heaviest underlying edge for an aggregated pair', () => {
  const topo: TopologySnapshot = { generatedAt:'', nodes:[
    { id:'pod:shop/api', kind:'pod', label:'api', namespace:'shop' },
    { id:'pod:shop/db', kind:'pod', label:'db', namespace:'shop' },
    { id:'pod:mon/g', kind:'pod', label:'g', namespace:'mon' } ], edges:[
    { id:'e1', source:'pod:shop/api', target:'pod:mon/g', metrics:{ DATA_TRANSFERRED:100 }, category:'INTER_AZ' },
    { id:'e2', source:'pod:shop/db', target:'pod:mon/g', metrics:{ DATA_TRANSFERRED:900 }, category:'INTRA_AZ' } ] };
  expect(resolveEdge(topo, 'namespace', 'shop', 'mon', 'DATA_TRANSFERRED')?.id).toBe('e2');
  expect(resolveEdge(topo, 'namespace', 'mon', 'shop', 'DATA_TRANSFERRED')).toBeNull(); // direction matters
});
