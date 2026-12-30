import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FlowEdge } from '@/lib/types';
import { getFlowsWindowPair } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({
  getFlowsWindowPair: vi.fn(),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  lensCacheKey: (route: string, url: string) => `${route}?${new URL(url).searchParams}`,
}));

const read = vi.mocked(getFlowsWindowPair);

const service = { podNamespace: 'shop', serviceName: 'cart' };
const flow = (metric: FlowEdge['metric'], value: number): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric, category: 'INTRA_AZ', bucket: '2026-12-30T11:55:00Z',
  value, unit: '', a: service, b: service, traversedConstructs: [] });

const get = async (query = '') => {
  const res = await GET(new Request(`http://x/api/attention${query}`));
  return { status: res.status, body: await res.json() };
};
const kinds = async (query: string) =>
  (await get(query)).body.items.flatMap((i: { signals: { kind: string; baseline: number }[] }) =>
    i.signals.map((s) => [s.kind, s.baseline]));

beforeEach(() => {
  read.mockReset();
  // 12 retransmissions and 6 timeouts per GB: just over the defaults of 10 and 5.
  read.mockResolvedValue({
    current: [flow('DATA_TRANSFERRED', 1e9), flow('RETRANSMISSIONS', 12), flow('TIMEOUTS', 6)],
    prior: [flow('DATA_TRANSFERRED', 200e6)],
  });
});
afterEach(() => vi.restoreAllMocks());

it('always reads the 12-bucket pair', async () => {
  expect((await get('?buckets=288')).status).toBe(200);
  expect(read).toHaveBeenCalledWith(12);
});

it('passes the thresholds of the query to the lens', async () => {
  expect(await kinds('?retrans=100&timeout=2&sigma=10')).toEqual([['timeout', 2]]);
});

it('falls back to the defaults for invalid thresholds', async () => {
  expect(await kinds('?retrans=abc&timeout=-1&sigma=0'))
    .toEqual([['spike', 200e6], ['retrans', 10], ['timeout', 5]]);
});

it('answers 500 without detail when the flow read fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  read.mockRejectedValue(new Error('ddb down'));
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
});
