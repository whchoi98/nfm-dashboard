import { beforeEach, expect, it, vi } from 'vitest';
import * as ddb from '@/lib/ddb';
import type { DnsAggregate } from '@/lib/types';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({ getDns: vi.fn() }));
const item = (name: string, over: Partial<DnsAggregate> = {}) => ({
  enabled: true, topDomains: [{ name, count: 1, internal: false }], cycleTs: '2027-01-01T00:00:00Z', minutes: 16, ...over }) as DnsAggregate;
const byCluster = [{ cluster: 'blue', source: 'coredns' as const, count: 9, failRate: 0, p95: 1 }];
let stored: Record<string, DnsAggregate>;
beforeEach(() => {
  stored = { all: item('all.com', { clusters: ['blue', 'red'], byCluster }), blue: item('blue.com') };
  vi.mocked(ddb.getDns).mockImplementation(async (cluster = 'all') => stored[cluster] ?? null);
});
const ask = async (query = '') => (await GET(new Request(`http://x/api/analytics/dns${query}`))).json() as Promise<DnsAggregate>;

it('answers all clusters together without a choice', async () => {
  for (const query of ['', '?cluster=all']) expect(await ask(query)).toEqual(stored.all);
});

it('answers the queries of the chosen cluster, and which clusters have a log', async () => {
  expect(await ask('?cluster=blue')).toEqual({ ...stored.blue, clusters: ['blue', 'red'] });
});

it('has nothing of a cluster without a log, and does not say that it has one', async () => {
  const empty = { enabled: false, topDomains: [], failures: [], cycleTs: '2027-01-01T00:00:00Z' };
  expect(await ask('?cluster=green')).toMatchObject({ ...empty, clusters: ['blue', 'red'] });
  // No item of its own: a collector before v0.22.0 has only the sum.
  expect(await ask('?cluster=red')).toMatchObject({ ...empty, clusters: ['blue'] });
  // Its log was there once. The item stays for some days.
  stored.green = item('old.com');
  expect(await ask('?cluster=green')).toMatchObject({ ...empty, clusters: ['blue', 'red'] });
});

it('does not know any cluster before the first collection', async () => {
  stored = {};
  for (const query of ['', '?cluster=blue']) {
    const answer = await ask(query);
    expect([answer.enabled, answer.clusters, answer.cycleTs]).toEqual([false, undefined, null]);
  }
});
