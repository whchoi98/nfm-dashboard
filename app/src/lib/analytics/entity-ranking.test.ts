import { describe, expect, it } from 'vitest';
import type { FlowEdge, TraversedComponent } from '../types';
import {
  azMatrix, billedPaths, entityRef, homeLens, HOME_VIEWS, parseHomeView, rankCategories,
  rankComponents, rankInstances, rankNamespaces, rankRetransPaths, trendAxis,
} from './entity-ranking';

const NOW = Date.parse('2026-12-30T12:07:00Z');
const at = (hhmm: string) => `2026-12-30T${hhmm}:00Z`;

function flow(over: Partial<FlowEdge>): FlowEdge {
  return {
    edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ',
    bucket: at('12:00'), value: 0, unit: 'Bytes', a: {}, b: {}, traversedConstructs: [],
    ...over,
  } as FlowEdge;
}

const svc = (name: string) => ({ podNamespace: 'shop', serviceName: name });
const retrans = (over: Partial<FlowEdge>) => flow({ metric: 'RETRANSMISSIONS', unit: 'Count', ...over });
const axisOf = (flows: FlowEdge[], buckets = 12) => trendAxis(flows, buckets, NOW);

describe('parseHomeView', () => {
  it('accepts the three views and nothing else', () => {
    expect(HOME_VIEWS).toEqual(['infra', 'network', 'kubernetes']);
    expect(HOME_VIEWS.map(parseHomeView)).toEqual(['infra', 'network', 'kubernetes']);
    for (const v of ['abc', '', null, undefined]) expect(parseHomeView(v)).toBeNull();
  });
});

describe('entityRef', () => {
  it('says which cluster a pod or service is of, where the flow says it', () => {
    expect(entityRef({ podNamespace: 'shop', podName: 'cart-7d9', serviceName: 'cart', cluster: 'one' }))
      .toEqual({ key: 'service:shop/cart@one', name: 'shop/cart@one', kind: 'service', namespace: 'shop' });
    expect(entityRef({ podNamespace: 'shop', podName: 'cart-7d9', cluster: 'one' }).name).toBe('shop/cart-7d9@one');
    expect(entityRef({ instanceId: 'i-1', cluster: 'one' }).name).toBe('i-1');
  });

  it('names an endpoint by service, pod, instance ID, then IP', () => {
    expect(entityRef({ ip: '10.0.1.5' })).toMatchObject({ name: '10.0.1.5', kind: 'ip', namespace: null });
    expect(entityRef({ ip: '10.0.1.5', instanceId: 'i-1' })).toMatchObject({ name: 'i-1', kind: 'instance' });
    expect(entityRef({ podNamespace: 'shop', podName: 'cart-7d9', serviceName: 'cart' }))
      .toMatchObject({ name: 'shop/cart', kind: 'service', namespace: 'shop' });
    expect(entityRef({ podNamespace: 'shop', podName: 'cart-7d9', instanceId: 'i-1' }))
      .toMatchObject({ name: 'shop/cart-7d9', kind: 'pod' });
    expect(entityRef({ serviceName: 'cart', ip: '10.0.1.5' })).toMatchObject({ name: 'cart', namespace: null });
    expect(entityRef({})).toMatchObject({ name: '?', kind: 'unknown' });
  });

  it('gives a service and a pod of the same name different keys', () => {
    expect(entityRef(svc('cart')).key).not.toBe(entityRef({ podNamespace: 'shop', podName: 'cart' }).key);
  });
});

describe('trendAxis', () => {
  it('3 h windows keep 5-minute points; 24 h windows sum to hours and drop the open hour', () => {
    const flows = ['10:55', '11:00', '11:05', '12:00', '12:05'].map((t) => flow({ bucket: at(t), value: 1 }));
    const fine = axisOf(flows, 36);
    expect(fine.length).toBe(5);
    expect(flows.map((f) => fine.indexOf(f.bucket))).toEqual([0, 1, 2, 3, 4]);
    const hourly = axisOf(flows, 288);
    expect(hourly.length).toBe(2);
    expect(flows.map((f) => hourly.indexOf(f.bucket))).toEqual([0, 1, 1, null, null]);
  });

  it('a bucket missing from every flow is not a point; a bucket missing for one entity is 0', () => {
    const flows = [
      flow({ bucket: at('11:40'), value: 5, a: svc('a') }),
      flow({ bucket: at('11:50'), value: 7, a: svc('a') }),
      flow({ bucket: at('11:50'), value: 2, a: { podNamespace: 'pay', serviceName: 'b' } }),
    ];
    const rows = rankNamespaces(flows, axisOf(flows)).rows;
    expect(rows.map((r) => [r.name, r.spark])).toEqual([['shop', [5, 7]], ['pay', [0, 2]]]);
  });

  it('keeps the open hour in the total while leaving it out of the spark', () => {
    const flows = [
      flow({ bucket: at('11:00'), value: 10, a: svc('a') }),
      flow({ bucket: at('12:00'), value: 3, a: svc('a') }),
    ];
    expect(rankNamespaces(flows, axisOf(flows, 288)).rows[0]).toMatchObject({ total: 13, spark: [10] });
  });
});

describe('rankings', () => {
  it('counts a flow with the same instance on both ends once', () => {
    const flows = [flow({ value: 100,
      a: { instanceId: 'i-1', az: 'az1', podNamespace: 'shop', podName: 'x' },
      b: { instanceId: 'i-1', az: 'az1' } })];
    const r = rankInstances(flows, axisOf(flows));
    expect(r.rows).toEqual([{ key: 'i-1', name: 'i-1', sub: 'az1', namespace: null, total: 100,
      aux: { kind: 'share', value: 1 }, spark: [100] }]);
    expect(r.excludedShare).toBe(0);
  });

  it('takes the AZ of an instance from a later flow when the first one lacks it', () => {
    const flows = [
      flow({ value: 1, a: { instanceId: 'i-1' } }),
      flow({ value: 1, a: { instanceId: 'i-1', az: 'az2' } }),
    ];
    expect(rankInstances(flows, axisOf(flows)).rows.map((r) => r.sub)).toEqual(['az2']);
  });

  it('takes the AZ from the other end when both ends are one instance', () => {
    const flows = [flow({ value: 1, a: { instanceId: 'i-1' }, b: { instanceId: 'i-1', az: 'az3' } })];
    expect(rankInstances(flows, axisOf(flows)).rows.map((r) => r.sub)).toEqual(['az3']);
  });

  it('ranks at most 8 rows and breaks ties by name', () => {
    const flows = 'jihgfedcba'.split('').map((n) => flow({ value: 10, a: { instanceId: `i-${n}` } }));
    const rows = rankInstances(flows, axisOf(flows)).rows;
    expect(rows.map((r) => r.name)).toEqual('abcdefgh'.split('').map((n) => `i-${n}`));
    expect(rankInstances(flows, axisOf(flows), 2).rows).toHaveLength(2);
  });

  it('A→B and B→A flows become one retransmission path', () => {
    const flows = [
      flow({ value: 1e9, a: svc('db'), b: svc('cart') }),
      flow({ value: 1e9, a: svc('cart'), b: svc('db') }),
      retrans({ value: 4, a: svc('db'), b: svc('cart') }),
      retrans({ value: 6, a: svc('cart'), b: svc('db') }),
      flow({ value: 500, a: svc('quiet'), b: svc('db') }), // no retransmissions → not a row
    ];
    const r = rankRetransPaths(flows, axisOf(flows));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'shop/cart ↔ shop/db', total: 10, spark: [10],
      aux: { kind: 'perGb', value: 5 }, edgeHash: 'h' });
  });

  it('carries the flow with the most retransmissions of a pair, in any input order', () => {
    const pair = { a: svc('cart'), b: svc('db') };
    const flows = [
      retrans({ edgeHash: 'light', value: 5, ...pair }),
      retrans({ edgeHash: 'heavy', value: 3, ...pair, bucket: at('11:55') }),
      retrans({ edgeHash: 'heavy', value: 4, ...pair }),
      // More bytes do not make a flow the one with the retransmissions.
      flow({ edgeHash: 'bytes', value: 1e9, ...pair }),
    ];
    for (const list of [flows, [...flows].reverse()]) {
      expect(rankRetransPaths(list, axisOf(list)).rows[0].edgeHash).toBe('heavy');
    }
  });

  it('takes the smaller hash when two flows of a pair are equally heavy', () => {
    const flows = ['b', 'a'].map((edgeHash) => retrans({ edgeHash, value: 2, a: svc('x'), b: svc('y') }));
    for (const list of [flows, [...flows].reverse()]) {
      expect(rankRetransPaths(list, axisOf(list)).rows[0].edgeHash).toBe('a');
    }
  });

  it('only the path ranking carries an edge', () => {
    const flows = [flow({ value: 1, a: svc('a'), b: svc('b') })];
    expect(rankNamespaces(flows, axisOf(flows)).rows[0]).not.toHaveProperty('edgeHash');
  });

  it('namespace excludedShare is 0.74 when 74% of bytes have no Kubernetes name on either end', () => {
    const flows = [
      flow({ value: 26, a: svc('a'), b: svc('b') }),
      flow({ value: 74, a: { ip: '10.0.0.1' }, b: { instanceId: 'i-1' } }),
    ];
    const r = rankNamespaces(flows, axisOf(flows));
    expect(r.excludedShare).toBeCloseTo(0.74);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'shop', namespace: 'shop', total: 26 });
    expect(r.rows[0].aux?.value).toBeCloseTo(0.26);
  });

  it('empty flows give no rows and excludedShare null (no NaN)', () => {
    const axis = axisOf([]);
    for (const rank of [rankInstances, rankNamespaces, rankRetransPaths, rankComponents, rankCategories]) {
      expect(rank([], axis)).toEqual({ rows: [], excludedShare: null });
    }
    expect(azMatrix([])).toEqual({ cells: [], sameAzShare: null, unknownShare: null });
    expect(billedPaths([])).toEqual([]);
  });

  it('components skip Instance and NetworkInterface and count a repeated NAT gateway once', () => {
    const nat: TraversedComponent = { componentId: 'nat-1', componentType: 'AWS::EC2::NatGateway' };
    const flows = [
      flow({ value: 60, traversedConstructs: [
        { componentId: 'i-1', componentType: 'AWS::EC2::Instance' },
        { componentId: 'eni-1', componentType: 'AWS::EC2::NetworkInterface' },
        nat, nat,
        { componentArn: 'arn:aws:elasticloadbalancing:r:1:loadbalancer/app/web/abc', componentType: 'LB' },
        { componentId: 'vpce-1', serviceName: 's3', componentType: 'AWS::EC2::VPCEndpoint' },
      ] }),
      flow({ value: 40, traversedConstructs: [{ componentId: 'i-1', componentType: 'AWS::EC2::Instance' }] }),
    ];
    const r = rankComponents(flows, axisOf(flows));
    expect(r.rows.map((x) => [x.name, x.sub, x.total])).toEqual([
      ['nat-1', 'AWS::EC2::NatGateway', 60], ['s3 (vpce-1)', 'AWS::EC2::VPCEndpoint', 60], ['web', 'LB', 60],
    ]);
    expect(r.excludedShare).toBeCloseTo(0.4);
  });

  it('ranks categories by bytes with their share', () => {
    const flows = [flow({ value: 25 }), flow({ value: 75, category: 'INTER_AZ' })];
    expect(rankCategories(flows, axisOf(flows)).rows.map((r) => [r.name, r.aux?.value]))
      .toEqual([['INTER_AZ', 0.75], ['INTRA_AZ', 0.25]]);
  });
});

describe('azMatrix', () => {
  it('azMatrix merges az1/az2 with az2/az1 and reports same-AZ and unknown shares', () => {
    const flows = [
      flow({ value: 10, a: { az: 'az2' }, b: { az: 'az3' } }),
      flow({ value: 20, a: { az: 'az1' }, b: { az: 'az2' } }),
      flow({ value: 30, a: { az: 'az2' }, b: { az: 'az1' } }),
      flow({ value: 30, a: { az: 'az1' }, b: { az: 'az1' } }),
      flow({ value: 10, a: { az: 'az1' }, b: {} }),
    ];
    expect(azMatrix(flows)).toEqual({
      cells: [{ a: 'az1', b: 'az1', bytes: 30 }, { a: 'az1', b: 'az2', bytes: 50 },
        { a: 'az2', b: 'az3', bytes: 10 }],
      sameAzShare: 0.3, unknownShare: 0.1,
    });
  });
});

describe('billedPaths', () => {
  it('billedPaths names have no "unknown/" and carry a hint key', () => {
    const flows = [
      flow({ value: 2e9, category: 'INTER_AZ', a: { ip: '10.0.1.5' }, b: svc('db') }),
      flow({ value: 1e9, category: 'INTER_AZ', a: svc('db'), b: { ip: '10.0.1.5' } }),
      flow({ value: 1e9, category: 'INTER_VPC', a: { instanceId: 'i-1' }, b: { ip: '10.9.0.1' } }),
      flow({ value: 9e9, category: 'INTRA_AZ', a: svc('a'), b: svc('b') }), // free → not listed
    ];
    const rows = billedPaths(flows);
    expect(rows.map((r) => [r.name, r.bytes, r.hint])).toEqual([
      ['10.0.1.5 ↔ shop/db', 3e9, 'costHint.colocate'],
      ['10.9.0.1 ↔ i-1', 1e9, 'costHint.vpcEndpoint'],
    ]);
    expect(rows[0].usd).toBeCloseTo(0.03);
    expect(rows.some((r) => r.name.includes('unknown/'))).toBe(false);
    expect(billedPaths(flows, 1)).toHaveLength(1);
  });
});

describe('billedPaths links', () => {
  it('carries the flow with the largest charge of a pair, in any input order', () => {
    const pair = { a: svc('cart'), b: svc('db') };
    const flows = [
      // Most bytes, but free.
      flow({ edgeHash: 'free', value: 9e9, category: 'INTRA_AZ', ...pair }),
      flow({ edgeHash: 'small', value: 2e9, category: 'INTER_AZ', ...pair }),
      flow({ edgeHash: 'large', value: 1.5e9, category: 'INTER_AZ', ...pair }),
      flow({ edgeHash: 'large', value: 1.5e9, category: 'INTER_AZ', ...pair, bucket: at('11:55') }),
    ];
    for (const list of [flows, [...flows].reverse()]) {
      expect(billedPaths(list)[0].edgeHash).toBe('large');
    }
  });
});

describe('homeLens', () => {
  const flows = [
    flow({ value: 1e9, category: 'INTER_AZ', a: svc('cart'), b: svc('db') }),
    retrans({ value: 50, a: svc('cart'), b: svc('db') }),
  ];
  const opts = { buckets: 12, windowSeconds: 3600, now: NOW };

  it('returns only the parts of the requested view', () => {
    const infra = homeLens(flows, { ...opts, view: 'infra' });
    expect(Object.keys(infra).sort()).toEqual(
      ['az', 'billed', 'billedRatio', 'buckets', 'errorRates', 'instances', 'monthlyUsd', 'view']);
    expect(infra).toMatchObject({ view: 'infra', buckets: 12, billedRatio: 1 });
    const network = homeLens(flows, { ...opts, view: 'network' });
    expect(Object.keys(network).sort()).toEqual(
      ['breachCount', 'buckets', 'categories', 'components', 'errorRates', 'retransPaths', 'topShare', 'view']);
    expect(network).toMatchObject({ topShare: 1, breachCount: 2 });
    const k8s = homeLens(flows, { ...opts, view: 'kubernetes' });
    expect(Object.keys(k8s).sort()).toEqual(['buckets', 'errorRates', 'namespaces', 'view']);
  });

  it('gives no NaN or Infinity for an empty window in any view', () => {
    const numbers = (v: unknown): number[] =>
      typeof v === 'number' ? [v]
      : v && typeof v === 'object' ? Object.values(v).flatMap(numbers) : [];
    for (const view of HOME_VIEWS) {
      const found = numbers(homeLens([], { ...opts, view }));
      expect(found.length).toBeGreaterThan(0);
      expect(found.every(Number.isFinite)).toBe(true);
    }
  });

  it('groups the error-rate series by hour above 3 h and drops the hour in progress', () => {
    const old = [
      flow({ bucket: at('11:00'), value: 1e9 }),
      retrans({ bucket: at('11:05'), value: 8 }),
      flow({ bucket: at('12:00'), value: 1e9 }),
    ];
    expect(homeLens(old, { ...opts, buckets: 288, view: 'kubernetes' }).errorRates)
      .toEqual([{ t: at('11:00'), retransRate: 8, timeoutRate: 0 }]);
  });
});

describe('homeLens with a collected-bucket axis', () => {
  const times = Array.from({ length: 12 }, (_, i) => `11:${String(i * 5).padStart(2, '0')}`);
  const window = times.map((t, i) => flow({ bucket: at(t), value: 1, a: svc(i < 10 ? 'cart' : 'db') }));
  const cart = window.slice(0, 10);

  it('shows collected buckets without a matching flow as 0', () => {
    const out = homeLens(cart, {
      view: 'kubernetes', buckets: 12, windowSeconds: 3600, now: NOW, axis: axisOf(window),
    });
    if (out.view !== 'kubernetes') throw new Error('wrong view');
    expect(out.namespaces.rows[0].spark).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
    // A rate per GB is undefined without traffic, so those buckets stay out of the series.
    expect(out.errorRates).toHaveLength(10);
  });
});
