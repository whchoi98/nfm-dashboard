import { beforeEach, expect, it, vi } from 'vitest';
import type { FlowEdge } from '@/lib/types';
import { getFlowsWindowPair } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({
  getFlowsWindowPair: vi.fn(),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  lensCacheKey: (route: string, url: string) => `${route}?${new URL(url).searchParams}`,
  GRAIN_SWITCH_BUCKETS: 36,
}));

const read = vi.mocked(getFlowsWindowPair);

const flow = (a: FlowEdge['a'], value: number): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ',
  bucket: '2026-12-30T11:55:00Z', value, unit: 'Bytes', a, b: a, traversedConstructs: [] });

/** Empty rows in `n` 5-minute parts, so that a window counts as complete. */
const covering = (n: number) => Array.from({ length: n }, (_, i) =>
  ({ ...flow({ podNamespace: 'shop', serviceName: 's0' }, 0), bucket: `b${i}` }));

const keys = async (query: string): Promise<string[]> => {
  const res = await GET(new Request(`http://x/api/analytics/movers${query}`));
  return (await res.json()).dataTransferred.map((m: { key: string }) => m.key);
};

const svc = (ns: string, i: number) => flow({ podNamespace: ns, serviceName: `s${i}` }, 10 + i);
const unnamed = Array.from({ length: 9 }, (_, i) => flow({ ip: `10.0.0.${i}` }, 1000 + i));

beforeEach(() => {
  read.mockReset();
  read.mockResolvedValue({
    current: [...covering(12),
      ...unnamed, flow({}, 5000),
      ...Array.from({ length: 8 }, (_, i) => svc('shop', i)), svc('pay', 8),
      // Touches shop, so it survives the flow filter; its other end does not belong to it.
      { ...flow({ podNamespace: 'shop', serviceName: 's0' }, 1), b: { podNamespace: 'pay', serviceName: 'x' }, value: 100 },
    ],
    prior: covering(12),
  });
});

it('named=1 fills the top 8 with named services even when unnamed IPs moved more', async () => {
  const got = await keys('?named=1');
  expect(got).toHaveLength(8);
  expect(got.every((k) => k.startsWith('shop/') || k.startsWith('pay/'))).toBe(true);
});

it('named=1 with a namespace keeps only that namespace', async () => {
  const got = await keys('?named=1&namespace=shop');
  expect(got).toHaveLength(8);
  expect(got.every((k) => k.startsWith('shop/'))).toBe(true);
});

it('knows an instance by its ID and shows its address', async () => {
  read.mockResolvedValue({ current: [...covering(12), flow({ ip: '10.0.0.1' }, 9e9)], prior: [...covering(12), flow({ ip: '10.0.0.1', instanceId: 'i-0aa' }, 1e9)] });
  const body = await (await GET(new Request('http://x/api/analytics/movers'))).json();
  expect(body.dataTransferred[0]).toMatchObject({ key: 'i-0aa', label: 'i-0aa (10.0.0.1)' });
});

it('without named=1 the ranking is unchanged', async () => {
  const got = await keys('');
  expect(got[0]).toBe('unknown');
  expect(got.slice(1).every((k) => !k.includes('/'))).toBe(true);
  expect(await keys('?namespace=shop')).toContain('pay/x');
});

it.each([[12, 3], [288, 4]])('is empty, with insufficientPrior, when the current %i-bucket window is partial', async (buckets, held) => {
  read.mockResolvedValue({ current: covering(held), prior: covering(buckets === 12 ? 12 : 24) });
  const res = await GET(new Request(`http://x/api/analytics/movers?buckets=${buckets}`));
  expect(await res.json()).toEqual(
    { dataTransferred: [], retransmissions: [], timeouts: [], silent: [], insufficientPrior: true });
});
