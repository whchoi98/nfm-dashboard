import { expect, it } from 'vitest';
import { aggregateDns } from './dns.js';
import type { DnsRecord } from './dns-parse.js';
import type { FlowEdge } from './types.js';

const core = (name: string, over: Partial<DnsRecord> = {}): DnsRecord =>
  ({ source: 'coredns', clientIp: '10.0.1.5', name, qtype: 'A', rcode: 'NOERROR', count: 1, answerIps: [], ...over });
const resolver = (name: string, over: Partial<DnsRecord> = {}): DnsRecord =>
  ({ source: 'resolver', clientIp: '10.100.1.20', srcId: 'i-abc', name, qtype: 'A', rcode: 'NOERROR', count: 1, answerIps: [], ...over });
const flow = (ip: string) => ({ edgeHash: ip, a: { ip: '10.100.1.20' }, b: { ip } }) as FlowEdge;

it('is not enabled without a query', () => {
  expect(aggregateDns([]).enabled).toBe(false);
});

it('counts every query of a row', () => {
  const a = aggregateDns([
    core('api.shop.svc.cluster.local', { count: 20 }), core('api.shop.svc.cluster.local', { count: 5, qtype: 'AAAA' }),
    core('nope.internal', { clientIp: '10.0.2.9', count: 10, rcode: 'NXDOMAIN' }), core('nope.internal', { clientIp: '10.0.2.9', count: 30 }),
  ]);
  expect(a.topDomains).toEqual([{ name: 'nope.internal', count: 40, internal: true }, { name: 'api.shop.svc.cluster.local', count: 25, internal: true }]);
  expect(a.queryTypes).toEqual([{ type: 'A', count: 60 }, { type: 'AAAA', count: 5 }]);
  expect(a.failures).toEqual([
    { key: '10.0.2.9', label: '10.0.2.9', nxdomain: 10, servfail: 0, total: 40, failRate: 0.25 },
    { key: 'shop', label: 'shop', nxdomain: 0, servfail: 0, total: 25, failRate: 0 },
  ]);
  expect(a.resolution.links.map((l) => l.value).sort((x, y) => x - y)).toEqual([25, 40]);
  expect(a.bySource.coredns).toMatchObject({ count: 65, failRate: 10 / 65 });
  expect(aggregateDns([resolver('ddb.amazonaws.com')]).topDomains[0].internal).toBe(false);
});

it('takes the response times from their steps, each weighing as much as it has queries', () => {
  const latency = [{ ms: 40, max: 44, count: 6 }, { ms: 0.1, max: 0.11, count: 80 }, { ms: 2, max: 2.1, count: 14 }];
  const a = aggregateDns([core('a.com', { count: 1000 })], { latency });
  expect(a.latency).toEqual({ p50: 0.1, p90: 2, p95: 40, max: 44, count: 100 });
  expect(a.bySource.coredns).toMatchObject({ latencyP50: 0.1, latencyP95: 40, latencySampleCount: 100 });
  // The log of the Resolver has no response times.
  expect(a.bySource.resolver).toEqual({ latencyP50: 0, latencyP95: 0, latencySampleCount: 0, failRate: 0, count: 0 });
});

it('names an address of the flows after the answer of the resolver', () => {
  const records = [core('svc.local', { answerIps: ['10.0.0.9'] }), resolver('ddb.amazonaws.com', { answerIps: ['10.0.0.8', '10.0.0.7'] })];
  expect(aggregateDns(records, { flows: [flow('10.0.0.9'), flow('10.0.0.8')] }).nameFlow).toEqual([{ ip: '10.0.0.8', name: 'ddb.amazonaws.com' }]);
});

it('compares the sources over all that was logged, also over what is not counted', () => {
  const own = core('a.com', { count: 9 }), forwarded = resolver('a.com', { count: 4, rcode: 'SERVFAIL' });
  const a = aggregateDns([own], { logged: [own, forwarded] });
  expect(a.topDomains).toEqual([{ name: 'a.com', count: 9, internal: false }]);
  expect(a.bySource.resolver).toMatchObject({ count: 4, failRate: 1 });
});

it('tells the same namespace and address of two clusters apart', () => {
  const both = (cluster: string) => [core('api.shop.svc.cluster.local', { cluster }), core('x.com', { cluster })];
  const a = aggregateDns([...both('blue'), ...both('green'), resolver('x.com')], { marked: true });
  expect(a.failures.map((f) => f.key).sort()).toEqual(['10.0.1.5@blue', '10.0.1.5@green', '10.100.1.20', 'shop@blue', 'shop@green']);
  expect(a.failures.every((f) => f.label === f.key)).toBe(true);
  expect(a.resolution.nodes.map((n) => n.name)).toEqual(expect.arrayContaining(['10.0.1.5@blue', '10.0.1.5@green', 'i-abc']));
  expect(aggregateDns(both('blue')).failures.map((f) => f.key).sort()).toEqual(['10.0.1.5', 'shop']);
});

it('stays small enough to be stored and keeps the sums', () => {
  const many = Array.from({ length: 1500 }, (_, i) => core(`host-${i}.com`, { clientIp: `10.0.${i >> 8}.${i & 255}`, count: i + 1, rcode: i % 2 ? 'NXDOMAIN' : 'NOERROR' }));
  const a = aggregateDns(many);
  const sum = (pick: (f: (typeof a.failures)[number]) => number) => a.failures.reduce((s, f) => s + pick(f), 0);
  expect(a.failures).toHaveLength(501);
  expect(sum((f) => f.total)).toBe(1500 * 1501 / 2);
  expect(sum((f) => f.nxdomain)).toBe(many.filter((r) => r.rcode === 'NXDOMAIN').reduce((s, r) => s + r.count, 0));
  // The sources with the most failures keep their row; the others are one row without a name.
  expect(a.failures.map((f) => f.key)).toEqual(expect.arrayContaining(['10.0.5.219', 'unknown']));
  expect(a.resolution.links).toHaveLength(1000);
  expect(Math.min(...a.resolution.links.map((l) => l.value))).toBe(501);
  expect(a.resolution.nodes).toHaveLength(2000);
});

it('does not count a step of the search list as a failure, and not as an answer either', () => {
  const a = aggregateDns([core('api.example.com.cluster.local', { count: 30, rcode: 'NXDOMAIN', searched: true }), core('api.example.com', { count: 9 }), core('gone.com', { count: 1, rcode: 'NXDOMAIN' })]);
  expect(a.failures).toEqual([{ key: '10.0.1.5', label: '10.0.1.5', nxdomain: 1, servfail: 0, total: 10, failRate: 0.1 }]);
  // It is a query all the same.
  expect(a.bySource.coredns).toMatchObject({ count: 40, failRate: 0.1 });
  expect(a.queryTypes).toEqual([{ type: 'A', count: 40 }]);
});

it('fits into an item also when somebody asks for very long names and many types', () => {
  const long = (i: number) => `${String(i).padStart(6, '0')}${'\\255'.repeat(240)}.example.com`;
  const many = Array.from({ length: 3000 }, (_, i) => resolver(long(i), { clientIp: `10.0.${i >> 8}.${i & 255}`, srcId: `i-${i}`, qtype: `TYPE${i}`, count: i + 1, rcode: 'NXDOMAIN', answerIps: [`52.0.${i >> 8}.${i & 255}`] }));
  const a = aggregateDns(many, { flows: many.map((r) => flow(r.answerIps[0])) });
  expect(Buffer.byteLength(JSON.stringify(a))).toBeLessThan(380_000);
  expect(a.resolution.links.length).toBeGreaterThan(50);
  expect(Math.max(...a.resolution.links.map((l) => l.value))).toBe(3000);
  expect(a.failures.reduce((s, f) => s + f.nxdomain, 0)).toBe(3000 * 3001 / 2);
});
