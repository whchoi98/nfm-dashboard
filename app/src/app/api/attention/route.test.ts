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
const at = (i: number) => new Date(Date.parse('2026-12-30T10:00:00Z') + i * 300_000).toISOString();
const flow = (metric: FlowEdge['metric'], value: number, bucket = at(0)): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric, category: 'INTRA_AZ', bucket,
  value, unit: '', a: service, b: service, traversedConstructs: [] });
/** The window's totals plus empty rows in the other 5-minute parts, so that it covers `parts`. */
const window_ = (flows: FlowEdge[], parts = 12) =>
  [...flows, ...Array.from({ length: parts }, (_, i) => flow('DATA_TRANSFERRED', 0, at(i)))];
const totals = [flow('DATA_TRANSFERRED', 1e9), flow('RETRANSMISSIONS', 12), flow('TIMEOUTS', 6)];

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
    current: window_(totals),
    prior: window_([flow('DATA_TRANSFERRED', 200e6)]),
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

it('says that a full pair of windows was observed and compared', async () => {
  expect((await get()).body).toMatchObject({ observed: true, compared: true });
});

it.each([
  ['current', window_(totals, 3), window_([flow('DATA_TRANSFERRED', 200e6)])],
  ['prior', window_(totals), window_([flow('DATA_TRANSFERRED', 200e6)], 3)],
])('keeps only the threshold signals when the %s window holds 3 of 12 parts', async (_, current, prior) => {
  read.mockResolvedValue({ current, prior });
  expect(await kinds('')).toEqual([['retrans', 10], ['timeout', 5]]);
  expect((await get()).body).toMatchObject({ observed: true, compared: false });
});

it('says that an empty current window was not observed', async () => {
  read.mockResolvedValue({ current: [], prior: window_(totals) });
  expect((await get()).body).toEqual({ items: [], observed: false, compared: false, notCompared: [], observedIn: [] });
});

it('names the clusters that have data of the last hour', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green,nfm-vpc-all');
  const of = (monitor: string, flows: FlowEdge[]) => flows.map((f) => ({ ...f, monitor }));
  read.mockResolvedValue({
    current: [...of('nfm-eks-blue', window_(totals)), ...of('nfm-vpc-all', window_(totals))], prior: of('nfm-eks-green', window_(totals)),
  });
  expect((await get()).body.observedIn).toEqual(['blue']);
  vi.unstubAllEnvs();
});

it('answers 500 without detail when the flow read fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  read.mockRejectedValue(new Error('ddb down'));
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
});
