import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getCoverage, getFlowsWindow, getFlowsWindowPair } from '@/lib/ddb';
import type { FlowEdge } from '@/lib/types';
import { GET as attention } from '../attention/route';
import { GET as kpis } from '../kpis/route';
import { GET } from './route';

vi.mock('@/lib/cw-metrics', async (original) => ({
  ...(await original<typeof import('@/lib/cw-metrics')>()),
  getNfmMetrics: vi.fn(),
}));
vi.mock('@/lib/ddb', () => ({
  getCoverage: vi.fn(),
  getCollectionStatus: async () => null,
  getFlowsWindow: vi.fn(),
  getFlowsWindowPair: vi.fn(),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  lensCacheKey: (route: string, url: string) => `${route}?${new URL(url).searchParams}`,
}));

const now = Date.parse('2026-12-31T12:07:00Z');
const bucket = (i: number) => new Date(Date.parse('2026-12-31T12:05:00Z') - i * 300_000).toISOString().replace('.000Z', 'Z');
/** An hour of one service of a cluster, over the threshold of retransmissions. */
const hour = (cluster: string, retrans: number, from = 0): FlowEdge[] => Array.from({ length: 12 }, (_, i) => i).flatMap((i) =>
  (['DATA_TRANSFERRED', 'RETRANSMISSIONS'] as const).map((metric) => {
    const end = { podNamespace: 'shop', serviceName: 'cart', cluster };
    return { edgeHash: 'e', monitor: `nfm-eks-${cluster}`, metric, category: 'INTRA_AZ' as const, bucket: bucket(from + i),
      value: metric === 'RETRANSMISSIONS' ? retrans : 50e6, unit: '', a: end, b: end, traversedConstructs: [] };
  }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const current = [...hour('one', 40), ...hour('two', 0)];
  vi.mocked(getFlowsWindow).mockReset().mockResolvedValue(current);
  vi.mocked(getFlowsWindowPair).mockReset().mockResolvedValue({ current, prior: [...hour('one', 40, 12), ...hour('two', 0, 12)] });
  vi.mocked(getCoverage).mockReset().mockResolvedValue({ standalone: [], eksNodeCount: 15, eksClusters: { one: 8, two: 3, other: 4 } });
  vi.mocked(getNfmMetrics).mockReset().mockResolvedValue(Object.fromEntries(['one', 'two'].flatMap((c, i) =>
    ['DataTransferred', 'Retransmissions'].map((metric) => [`${metric}:nfm-eks-${c}`,
      { metric, monitor: `nfm-eks-${c}`, timestamps: [bucket(2), bucket(0)], values: [100 * (i + 1), 300] }]))));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ask = async (get: (req: Request) => Promise<Response>, query = '') => {
  const res = await get(new Request(`http://x/api${query}`));
  return { status: res.status, body: await res.json() };
};

it('has a row per cluster, also for one that is not collected', async () => {
  const { status, body } = await ask(GET, '?buckets=12');
  expect(status).toBe(200);
  expect(body.clusters.map((c: { name: string; state: string; critical: number; nodes: number }) => [c.name, c.state, c.critical, c.nodes]))
    .toEqual([['one', 'ok', 1, 8], ['two', 'ok', 0, 3], ['other', 'uncollected', 0, 4]]);
  expect(body).toMatchObject({ buckets: 12, metricsAvailable: true });
  // Without the five minutes in progress, which would look like a drop of every cluster.
  expect(body.traffic.map((s: { label: string; points: { t: string }[] }) => [s.label, s.points.map((p) => p.t)])).toEqual([['one', [bucket(2)]], ['two', [bucket(2)]]]);
  expect(vi.mocked(getFlowsWindow)).toHaveBeenCalledWith(12, { everyMonitor: true });
});

it.each(['?buckets=12', '?buckets=288'])('has the values of the home of that cluster (%s)', async (query) => {
  const { body } = await ask(GET, query);
  for (const row of body.clusters.slice(0, 2)) {
    const home = (await ask(kpis, `${query}&cluster=${row.name}`)).body.kpis;
    for (const key of ['dataTransferred', 'retransmissions', 'timeouts', 'rtt']) expect([key, row[key]]).toEqual([key, home[key].value]);
  }
});

it('counts with the thresholds of the request what the home lists with them', async () => {
  const query = '?retrans=2000&timeout=5&sigma=3';
  const { body } = await ask(GET, query);
  expect((await ask(attention, query)).body.items).toEqual([]);
  expect(body.clusters.map((c: { critical: number; warn: number }) => c.critical + c.warn)).toEqual([0, 0, 0]);
});

it('says that CloudWatch could not be read, and keeps what the flows say', async () => {
  vi.mocked(getNfmMetrics).mockRejectedValue(new Error('denied'));
  const { status, body } = await ask(GET);
  expect(status).toBe(200);
  expect(body).toMatchObject({ metricsAvailable: false, traffic: [] });
  expect(body.clusters[0]).toMatchObject({ name: 'one', state: 'ok', critical: 1, dataTransferred: null });
});

it('answers 500 without detail when the flows cannot be read', async () => {
  vi.mocked(getFlowsWindow).mockRejectedValue(new Error('ddb down'));
  expect(await ask(GET)).toEqual({ status: 500, body: { error: 'internal error' } });
});
