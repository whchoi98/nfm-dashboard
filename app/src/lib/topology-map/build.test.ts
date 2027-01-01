import { describe, expect, it } from 'vitest';
import type { DestCategory, EndpointInfo, FlowEdge, MetricName } from '../types';
import { buildTopologyMap, type TopologyMap } from './build';

const pod = (namespace: string, service: string, podName = `${service}-0`, ip = '10.0.0.1',
  vpcId = 'vpc-a'): EndpointInfo => ({ podNamespace: namespace, serviceName: service, podName, ip, vpcId });
const bare = (ip: string, vpcId = 'vpc-a', extra: EndpointInfo = {}): EndpointInfo => ({ ip, vpcId, ...extra });

let seq = 0;
const flow = (a: EndpointInfo, b: EndpointInfo, value = 100, extra: Partial<FlowEdge> = {}): FlowEdge => ({
  edgeHash: `h${String(++seq).padStart(3, '0')}`, monitor: 'nfm-eks-demo', metric: 'DATA_TRANSFERRED',
  category: 'INTRA_AZ', bucket: 'b0', value, unit: 'Bytes', a, b, ...extra,
});

const clusters: Record<string, string> = { 'nfm-eks-demo': 'demo', 'nfm-eks-blue': 'blue' };
const build = (flows: FlowEdge[], namespace?: string | null) => buildTopologyMap(flows, {
  windowSeconds: 3600, clusterOf: (m) => clusters[m] ?? null, namespace,
});
const ids = (map: TopologyMap) => map.cards.map((c) => c.id);
const card = (map: TopologyMap, id: string) => map.cards.find((c) => c.id === id)!;
const cart = pod('shop', 'cart');
const redis = pod('data', 'redis', 'redis-0', '10.0.0.2');

describe('the six rules that give an end of a flow its card', () => {
  it('1: a service or pod name makes a workload card', () => {
    const agent: EndpointInfo = { podNamespace: 'infra', podName: 'agent-x2k4p', ip: '10.0.0.3', vpcId: 'vpc-a' };
    const map = build([flow(cart, agent)]);
    expect(ids(map)).toEqual(['ns:demo/infra/agent', 'ns:demo/shop/cart']);
    expect(card(map, 'ns:demo/shop/cart')).toMatchObject({
      name: 'cart', box: { kind: 'namespace', name: 'shop', cluster: 'demo' } });
  });

  it('2: an unnamed address of a named pod joins its workload', () => {
    const map = build([flow(cart, redis), flow(bare('10.0.0.2'), cart, 7)]);
    expect(ids(map)).toEqual(['ns:demo/data/redis', 'ns:demo/shop/cart']);
    expect(map.links[0].metrics.bytes).toBe(107);
    expect(card(map, 'ns:demo/data/redis').members).toEqual([
      { name: 'redis-0', metrics: { bytes: 107, retransmissions: 0, timeouts: 0 } }]);
  });

  it('2: not with an instance ID, which also stands for a node that shares the address', () => {
    const node = bare('10.0.0.2', 'vpc-a', { instanceId: 'i-1', az: 'az-a' });
    expect(ids(build([flow(cart, redis), flow(node, cart)]))).toContain('node:az-a');
  });

  it('2: not for the same address in another VPC', () => {
    expect(ids(build([flow(cart, redis), flow(bare('10.0.0.2', 'vpc-b'), cart)]))).toContain('out:vpc:vpc-b');
  });

  it('3: an instance in a cluster VPC is a node of its AZ', () => {
    const map = build([flow(cart, bare('10.0.0.9', 'vpc-a', { instanceId: 'i-9', az: 'az-b' }))]);
    expect(card(map, 'node:az-b')).toMatchObject({
      name: 'az-b', box: { kind: 'nodes', name: null, cluster: null }, members: [{ name: 'i-9' }] });
  });

  it('4: S3 and DynamoDB by the category', () => {
    const map = build([
      flow(cart, { ip: '192.0.2.1' }, 1, { category: 'AMAZON_S3' }),
      flow(cart, { ip: '192.0.2.2' }, 1, { category: 'AMAZON_DYNAMODB' }),
    ]);
    expect(card(map, 'out:AMAZON_S3')).toMatchObject({
      name: 'AMAZON_S3', box: { kind: 'outside', name: null, cluster: null } });
    expect(ids(map)).toContain('out:AMAZON_DYNAMODB');
  });

  it('4: the client of an S3 flow is not taken for S3', () => {
    const client = bare('10.1.0.1', 'vpc-b', { instanceId: 'i-2' });
    const map = build([flow(client, { ip: '192.0.2.1' }, 5, { category: 'AMAZON_S3' })]);
    expect(ids(map)).toEqual(['out:AMAZON_S3', 'out:vpc:vpc-b']);
    expect(map.links).toHaveLength(1);
  });

  it('5: another VPC has a card of its own, an address in the cluster VPC is unnamed', () => {
    const map = build([flow(cart, bare('10.1.0.1', 'vpc-b')), flow(cart, bare('10.0.0.50'))]);
    expect(ids(map)).toEqual(['ns:demo/shop/cart', 'out:ip', 'out:vpc:vpc-b']);
    expect(card(map, 'out:vpc:vpc-b').name).toBe('vpc-b');
    expect(card(map, 'out:ip').name).toBe('ip');
  });

  it('6: other regions, and everything else is unclassified', () => {
    const map = build([
      flow(cart, { ip: '192.0.2.3' }, 1, { category: 'INTER_REGION' }),
      flow(cart, { ip: '192.0.2.4' }, 1, { category: 'UNCLASSIFIED' }),
    ]);
    expect(ids(map)).toEqual(['ns:demo/shop/cart', 'out:INTER_REGION', 'out:unclassified']);
  });
});

describe('buildTopologyMap', () => {
  it('uses the service name that another flow gives the same pod', () => {
    const unnamedService: EndpointInfo = { ...redis, serviceName: '', podName: 'redis-0' };
    const named = { ...redis, serviceName: 'redis-svc' };
    const map = build([flow(cart, unnamedService), flow(cart, named)]);
    expect(ids(map)).toEqual(['ns:demo/data/redis-svc', 'ns:demo/shop/cart']);
  });

  it('keeps two clusters apart', () => {
    const blue = (e: EndpointInfo) => ({ ...e, vpcId: 'vpc-b' });
    const map = build([
      flow(cart, redis, 100),
      flow(blue(cart), blue(redis), 3, { monitor: 'nfm-eks-blue' }),
    ]);
    expect(ids(map)).toEqual(['ns:blue/data/redis', 'ns:blue/shop/cart', 'ns:demo/data/redis', 'ns:demo/shop/cart']);
    expect(map.links.map((l) => l.metrics.bytes)).toEqual([3, 100]);
  });

  it('gives a workload one card when another monitor reports some of its flows', () => {
    const map = build([flow(cart, redis), flow(cart, redis, 1, { monitor: 'nfm-vpc-all' })]);
    expect(ids(map)).toEqual(['ns:demo/data/redis', 'ns:demo/shop/cart']);
  });

  it('leaves the cluster empty when no cluster monitor reports the workload', () => {
    const map = build([flow(cart, redis, 1, { monitor: 'nfm-vpc-all' })]);
    expect(ids(map)).toEqual(['ns:/data/redis', 'ns:/shop/cart']);
    expect(card(map, 'ns:/shop/cart').box.cluster).toBeNull();
  });

  describe('between two clusters', () => {
    const inCluster = (e: EndpointInfo, cluster: string) => ({ ...e, cluster });
    const api = pod('pay', 'api', 'api-0', '10.2.0.1', 'vpc-b');
    const local = flow(inCluster(api, 'blue'), inCluster(pod('pay', 'db', 'db-0', '10.2.0.2', 'vpc-b'), 'blue'), 1, { monitor: 'nfm-eks-blue' });
    const expected = ['ns:blue/pay/api', 'ns:blue/pay/db', 'ns:demo/shop/cart'];

    it('puts each end into its own cluster, not into that of the monitor', () => {
      expect(ids(build([flow(inCluster(api, 'blue'), inCluster(cart, 'demo')), local]))).toEqual(expected);
    });

    it('does the same for the address of a pod that only its own cluster names', () => {
      expect(ids(build([flow(bare('10.2.0.1', 'vpc-b'), inCluster(cart, 'demo')), local]))).toEqual(expected);
      // The monitor of all VPCs names the pod as well, without its cluster, and comes first here.
      const vpc = flow(api, api, 1, { monitor: 'nfm-vpc-all' });
      expect(ids(build([vpc, flow(bare('10.2.0.1', 'vpc-b'), inCluster(cart, 'demo')), local]))).toEqual(expected);
    });

    it('leaves the cluster of an address open when nobody says it', () => {
      const unknown = flow(pod('pay', 'job', 'job-0', '10.3.0.1', 'vpc-c'), cart, 1, { monitor: 'nfm-vpc-all' });
      const map = build([unknown, flow(bare('10.3.0.1', 'vpc-c'), inCluster(cart, 'demo'))]);
      expect(ids(map)).toEqual(['ns:/pay/job', 'ns:demo/shop/cart']);
    });
  });

  it('works without any Kubernetes name', () => {
    const a = bare('10.0.0.1', 'vpc-a', { instanceId: 'i-1', az: 'az-a' });
    const map = build([flow(a, bare('10.0.0.2'))]);
    expect(map.cards.every((c) => c.box.kind !== 'namespace')).toBe(true);
    expect(ids(map)).toEqual(['out:vpc:vpc-a']);
    expect(map.cards[0].inside.bytes).toBe(100);
  });

  it('reads a name stored as an empty text as missing', () => {
    const empty: EndpointInfo = { ip: '10.0.0.7', vpcId: 'vpc-a', podName: '', serviceName: '', podNamespace: '', instanceId: '' };
    expect(ids(build([flow(cart, empty)]))).toEqual(['ns:demo/shop/cart', 'out:ip']);
  });

  it('sums traffic inside a card without a link', () => {
    const map = build([flow(pod('shop', 'cart', 'cart-0'), pod('shop', 'cart', 'cart-1', '10.0.0.4'), 40)]);
    expect(map.links).toEqual([]);
    expect(map.cards[0]).toMatchObject({
      inside: { bytes: 40 }, metrics: { bytes: 0 }, memberCount: 2 });
    expect(map.cards[0].members.map((m) => m.metrics.bytes)).toEqual([40, 40]);
  });

  it('adds up the three metrics and leaves the round trip time out', () => {
    const of = (metric: MetricName, value: number) => flow(cart, redis, value, { metric });
    const map = build([of('DATA_TRANSFERRED', 9), of('RETRANSMISSIONS', 2), of('TIMEOUTS', 3), of('ROUND_TRIP_TIME', 500)]);
    expect(map.links[0].metrics).toEqual({ bytes: 9, retransmissions: 2, timeouts: 3 });
    expect(build([of('ROUND_TRIP_TIME', 500)]).cards).toEqual([]);
    expect(map.windowSeconds).toBe(3600);
  });

  it('keeps every byte, on a link or inside a card', () => {
    const flows = [
      flow(cart, redis, 11), flow(cart, pod('shop', 'cart', 'cart-1', '10.0.0.4'), 13),
      flow(cart, { ip: '192.0.2.1' }, 17, { category: 'AMAZON_S3' }),
      flow(bare('10.1.0.1', 'vpc-b'), bare('10.1.0.2', 'vpc-b'), 19),
    ];
    const map = build(flows);
    const total = map.links.reduce((s, l) => s + l.metrics.bytes, 0)
      + map.cards.reduce((s, c) => s + c.inside.bytes, 0);
    expect(total).toBe(60);
  });

  it('cuts the members at 50 and counts all of them', () => {
    const flows = Array.from({ length: 60 }, (_, i) =>
      flow(pod('shop', 'cart', `cart-${i}`, `10.0.1.${i}`), redis, i + 1));
    const c = card(build(flows), 'ns:demo/shop/cart');
    expect(c.memberCount).toBe(60);
    expect(c.members).toHaveLength(50);
    expect(c.members[0]).toMatchObject({ name: 'cart-59', metrics: { bytes: 60 } });
    expect(c.members[49].metrics.bytes).toBe(11);
  });

  it('gives a link its categories and at most 5 ports, both by bytes', () => {
    const on = (targetPort: number, value: number, category: DestCategory = 'INTRA_AZ') =>
      flow(cart, redis, value, { targetPort, category });
    const [link] = build([on(1, 1), on(2, 2), on(3, 3), on(4, 4), on(5, 5), on(6, 6, 'INTER_AZ'), flow(cart, redis, 1)]).links;
    expect(link).toMatchObject({
      id: 'ns:demo/data/redis|ns:demo/shop/cart', a: 'ns:demo/data/redis', b: 'ns:demo/shop/cart',
      ports: [6, 5, 4, 3, 2], categories: ['INTRA_AZ', 'INTER_AZ'],
    });
  });

  it('names the edge with the most bytes, the smaller hash on a tie', () => {
    const on = (edgeHash: string, value: number) => flow(cart, redis, value, { edgeHash });
    expect(build([on('e1', 5), on('e2', 4), on('e2', 4)]).links[0].topEdge).toBe('e2');
    expect(build([on('e9', 5), on('e3', 5)]).links[0].topEdge).toBe('e3');
  });

  it('keeps only the cards of a namespace and their direct peers', () => {
    const web = pod('web', 'front', 'front-0', '10.0.0.5');
    const flows = [flow(web, cart, 1), flow(cart, redis, 2), flow(redis, web, 4), flow(web, web, 8)];
    const map = build(flows, 'shop');
    expect(ids(map)).toEqual(['ns:demo/data/redis', 'ns:demo/shop/cart', 'ns:demo/web/front']);
    expect(map.links.map((l) => l.metrics.bytes)).toEqual([2, 1]);
    expect(card(map, 'ns:demo/web/front')).toMatchObject({ metrics: { bytes: 1 }, inside: { bytes: 0 } });
    expect(build(flows, 'all').links).toHaveLength(3);
  });

  it('does not depend on the order of the flows', () => {
    const flows = [
      flow(cart, redis, 5, { targetPort: 1 }), flow(cart, redis, 5, { targetPort: 2, category: 'INTER_AZ' }),
      flow(bare('10.0.0.2'), cart, 3),
      flow(cart, redis, 1, { monitor: 'nfm-vpc-all' }),
      flow(pod('shop', 'cart', 'cart-1', '10.0.0.4'), { ip: '192.0.2.1' }, 2, { category: 'AMAZON_S3' }),
    ];
    expect(build([...flows].reverse())).toEqual(build(flows));
  });
});
