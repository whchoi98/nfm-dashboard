import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EndpointInfo, FlowEdge } from '../types';
import { observe } from './observe';

afterEach(() => { vi.unstubAllEnvs(); });

const M = 300_000;
const T0 = Date.parse('2026-12-31T04:00:00Z');
/** The n-th bucket of the current hour, 0 to 11; negative numbers are in the hour before. */
const bucket = (n: number) => new Date(T0 + n * M).toISOString().replace(/\.\d+Z/, 'Z');
const AT = bucket(11);
const ends = (a: EndpointInfo, b: EndpointInfo) => `${JSON.stringify(a)}${JSON.stringify(b)}`;

const svc = (name: string, more: EndpointInfo = {}): EndpointInfo => ({ podNamespace: 'shop', serviceName: name, ip: `ip-${name}`, ...more });
const flow = (metric: FlowEdge['metric'], a: EndpointInfo, b: EndpointInfo, at: number, value: number, more: Partial<FlowEdge> = {}): FlowEdge => ({
  edgeHash: ends(a, b), monitor: 'nfm-eks-one', metric, category: 'INTRA_AZ', bucket: bucket(at), value, unit: '', a, b, targetPort: 6379, ...more,
});
const hour = Array.from({ length: 12 }, (_, i) => i);
/** 1 GB in the hour, evenly. */
const traffic = (a: EndpointInfo, b: EndpointInfo, from = 0, more: Partial<FlowEdge> = {}) =>
  hour.map((i) => flow('DATA_TRANSFERRED', a, b, from + i, 1e9 / 12, more));
const cluster = (monitor: string) => ({ 'nfm-eks-one': 'one' })[monitor] ?? null;

const cart = svc('cart', { instanceId: 'i-1', az: 'az-a', vpcId: 'vpc-1' });
const redis = svc('redis', { instanceId: 'i-2', az: 'az-c', vpcId: 'vpc-1' });
const quiet = [...traffic(cart, redis), ...traffic(cart, redis, -12)];
const seen = (extra: FlowEdge[], base = quiet) => {
  const all = [...base, ...extra];
  return observe({ current: all.filter((f) => f.bucket >= bucket(0)), prior: all.filter((f) => f.bucket < bucket(0)) }, AT, cluster);
};
const of = (s: ReturnType<typeof seen>, name: string) => s.observations.find((o) => o.name === name)!;

describe('observe', () => {
  it('counts the buckets with events and takes the first and last of them', () => {
    const s = seen([flow('RETRANSMISSIONS', cart, redis, 3, 20), flow('TIMEOUTS', cart, redis, 7, 9), flow('RETRANSMISSIONS', cart, redis, 7, 10), flow('RETRANSMISSIONS', cart, redis, 9, 0)]);
    expect(s).toMatchObject({ observed: true, compared: true });
    expect(of(s, 'shop/cart')).toMatchObject({
      key: 'service:shop/cart', kind: 'service', namespace: 'shop', severity: 'critical', buckets: 2, first: bucket(3), last: bucket(7),
      rates: { retrans: { value: expect.closeTo(30, 5), bar: 10 } }, clusters: ['one'], vpcs: ['vpc-1'],
    });
  });

  it('takes the cluster of a name from the name: the monitor of one cluster also sees the other end', () => {
    const [here, there] = [svc('cart', { cluster: 'one' }), svc('api', { cluster: 'two' })];
    const s = seen([flow('RETRANSMISSIONS', here, there, 1, 30)], [...traffic(here, there), ...traffic(here, there, -12)]);
    expect([of(s, 'shop/cart@one').clusters, of(s, 'shop/api@two').clusters]).toEqual([['one'], ['two']]);
  });

  it('names only critical kinds: a warning has none, a composite is a retransmission', () => {
    const warn = seen([flow('RETRANSMISSIONS', cart, redis, 1, 12)]);
    expect(of(warn, 'shop/cart')).toMatchObject({ severity: 'warn', kinds: [], buckets: 1 });
    // The traffic fell by three quarters while the rate is critical: retrans and composite.
    const both = seen([flow('RETRANSMISSIONS', cart, redis, 1, 40), ...traffic(cart, redis, -12), ...traffic(cart, redis, -12), ...traffic(cart, redis, -12)]);
    expect(of(both, 'shop/cart').kinds).toEqual(['retrans']);
  });

  it('keeps a spike apart from a rate', () => {
    const s = seen(traffic(cart, redis).concat(traffic(cart, redis), traffic(cart, redis), traffic(cart, redis), traffic(cart, redis), traffic(cart, redis)));
    expect(of(s, 'shop/cart')).toMatchObject({ severity: 'critical', kinds: ['spike'], buckets: 0, first: bucket(0), last: bucket(11), rates: {} });
  });

  it('finds the other end with the most events, from both sides', () => {
    const other = svc('other');
    const s = seen([...traffic(cart, other), flow('RETRANSMISSIONS', cart, redis, 1, 60), flow('RETRANSMISSIONS', other, cart, 1, 45)]);
    expect(of(s, 'shop/cart').peer).toBe('service:shop/redis');
    expect(of(s, 'shop/redis').peer).toBe('service:shop/cart');
    expect(of(s, 'shop/other').peer).toBe('service:shop/cart');
  });

  it('has no peer for a connection of a target with itself', () => {
    const s = seen([...traffic(cart, cart), flow('RETRANSMISSIONS', cart, cart, 1, 90)]);
    expect(of(s, 'shop/cart').peer).toBeNull();
  });

  it('dates a missing service by its last traffic', () => {
    const gone = svc('gone');
    const s = seen(traffic(gone, svc('idle'), -12).filter((f) => f.bucket <= bucket(-3)));
    expect(of(s, 'shop/gone')).toMatchObject({ severity: 'warn', kinds: ['missing'], first: bucket(-3), last: bucket(-3), buckets: 0 });
    expect(s.bytes('service:shop/gone')).toBe(0);
    expect(s.bytes('service:shop/cart')).toBeCloseTo(1e9);
  });

  it('names the other end of a missing connection only when that is missing as well', () => {
    const [front, back] = [svc('front'), svc('back')];
    const both = seen(traffic(front, back, -12));
    expect(of(both, 'shop/front')).toMatchObject({ kinds: ['missing'], peer: 'service:shop/back' });
    expect(of(both, 'shop/back')).toMatchObject({ kinds: ['missing'], peer: 'service:shop/front' });
    // Most of its traffic went to a service that is still there.
    const one = seen([...traffic(front, redis, -12), ...traffic(front, redis, -12), ...traffic(front, back, -12)]);
    expect(of(one, 'shop/front').peer).toBe('service:shop/back');
    const alone = seen(traffic(front, redis, -12));
    expect(of(alone, 'shop/front')).toMatchObject({ kinds: ['missing'], peer: null });
  });

  it('counts the traffic of the pods of an instance as traffic of the instance', () => {
    expect(seen([]).bytes('instance:i-1')).toBeCloseTo(1e9);
  });

  it('looks for no change when the hour before is incomplete', () => {
    const s = seen([...traffic(svc('gone'), svc('idle'), -12)].slice(0, 2), traffic(cart, redis));
    expect(s.compared).toBe(false);
    expect(s.observations).toEqual([]);
  });

  it('observes nothing without flows', () => {
    expect(observe({ current: [], prior: quiet }, AT, cluster)).toMatchObject({ observed: false, compared: false, observations: [] });
  });

  it('gives one key to an address with and without its instance', () => {
    const bare = { ip: '10.0.0.9' }; const named = { ip: '10.0.0.9', instanceId: 'i-9' };
    const s = seen([...traffic(bare, redis), flow('RETRANSMISSIONS', bare, redis, 1, 30), flow('RETRANSMISSIONS', named, redis, 5, 30)]);
    expect(s.observations.find((o) => o.key === 'instance:i-9')).toMatchObject({ buckets: 2, kinds: ['retrans'] });
  });
});

it('does not compare a cluster whose monitor has just started', () => {
  vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two');
  const at = (name: string) => [svc('cart', { cluster: name }), svc('redis', { cluster: name })] as const;
  const of2 = (name: string, from: number) => traffic(...at(name), from, { monitor: `nfm-eks-${name}`, edgeHash: 'same' });
  const s = seen([...of2('one', 0), ...of2('one', -12), ...of2('two', 0), ...of2('two', -12).slice(-3)], []);
  expect(s.compared).toBe(true);
  expect(s.observations).toEqual([]);
});

describe('figures', () => {
  const pods = Array.from({ length: 7 }, (_, i) => svc('cart', { podName: `cart-${i}`, instanceId: i < 5 ? 'i-1' : 'i-3', az: 'az-a', vpcId: 'vpc-1' }));
  const others = [svc('mail', { instanceId: 'i-1', az: 'az-a' }), svc('shop', { instanceId: 'i-1', az: 'az-a' })];
  const db = svc('db', { instanceId: 'i-7', az: 'az-c' });
  const s = seen([
    ...pods.flatMap((p, i) => [...traffic(p, redis), ...traffic(p, redis, -12), flow('RETRANSMISSIONS', p, redis, 2, 20 + i), flow('TIMEOUTS', p, redis, 4, 1)]),
    flow('RETRANSMISSIONS', pods[0], redis, -5, 3),
    ...others.flatMap((o) => traffic(o, db)), flow('RETRANSMISSIONS', others[0], db, 6, 2),
  ], []);
  const f = s.figures(['service:shop/cart', 'service:shop/redis']);

  it('adds up both hours of every target', () => {
    expect(f.at).toBe(AT);
    expect(f.targets[0]).toMatchObject({ name: 'shop/cart', now: { retrans: 161, timeouts: 7, buckets: 2 }, before: { retrans: 3, timeouts: 0, buckets: 1 } });
    expect(f.targets[0].now.bytes).toBeCloseTo(7e9);
    expect(f.targets[0].rates.retrans).toEqual({ value: expect.closeTo(23, 5), bar: 10 });
  });

  it('keeps the five connections with the most events', () => {
    expect(f.connections.map((c) => c.a.pod)).toEqual(['cart-6', 'cart-5', 'cart-4', 'cart-3', 'cart-2']);
    expect(f.connections[0]).toMatchObject({
      a: { name: 'shop/cart', az: 'az-a', node: 'i-3', vpc: 'vpc-1' }, b: { name: 'shop/redis', pod: null, az: 'az-c', node: 'i-2' },
      port: 6379, category: 'INTRA_AZ', cluster: 'one', retrans: 26, timeouts: 1,
    });
  });

  it('keeps the connections of two clusters apart, although the names and so the hash are the same', () => {
    const at = (name: string) => [svc('cart', { cluster: name }), svc('redis', { cluster: name })] as const;
    const rows = (name: string, events: number) => {
      const more = { edgeHash: 'same', monitor: `nfm-eks-${name}` };
      return [...traffic(...at(name), 0, more), flow('RETRANSMISSIONS', ...at(name), 2, events, more)];
    };
    const two = seen([...rows('one', 30), ...rows('two', 40)], []).figures(['service:shop/cart@one', 'service:shop/cart@two']);
    expect(two.connections.map((c) => [c.a.name, c.retrans])).toEqual([['shop/cart@two', 40], ['shop/cart@one', 30]]);
  });

  it('compares with the connections of others on the same nodes and between the same AZs', () => {
    expect(f.nodes).toEqual([{ place: 'i-1', connections: 2, withEvents: 1, events: 2, bytes: expect.closeTo(2e9, 0) }]);
    expect(f.azs).toEqual([{ place: 'az-a, az-c', connections: 2, withEvents: 1, events: 2, bytes: expect.closeTo(2e9, 0) }]);
  });
});
