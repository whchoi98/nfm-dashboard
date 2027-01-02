// A cluster whose monitor has just started, on every route that compares two windows.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EndpointInfo, FlowEdge } from '@/lib/types';
import { getFlowsWindowPair } from '@/lib/ddb';

vi.mock('@/lib/ddb', () => ({
  getFlowsWindowPair: vi.fn(),
  getCollectionHistory: async () => [],
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  lensCacheKey: (route: string, url: string) => `${route}?${new URL(url).searchParams}`,
  GRAIN_SWITCH_BUCKETS: 36,
}));
vi.mock('@/lib/cw-alarms', () => ({ readAlarms: async () => ({ alarms: [], ok: true }) }));
vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: async () => ({}) }));

/** Both clusters tripled in truth only in `one`; `two` has data in the newest bucket of the window before. */
function pairOf(buckets: number) {
  const rows = (cluster: string, window: string, n: number[], values: Partial<Record<FlowEdge['metric'], number>>) => n.flatMap((i) =>
    Object.entries(values).map(([metric, value]): FlowEdge => {
      const end: EndpointInfo = { podNamespace: 'shop', serviceName: 'cart', cluster };
      return { edgeHash: 'e', monitor: `nfm-eks-${cluster}`, metric: metric as FlowEdge['metric'], category: 'INTRA_AZ', bucket: `${window}${i}`, value, unit: '', a: end, b: end };
    }));
  const all = Array.from({ length: buckets }, (_, i) => i);
  const busy = { DATA_TRANSFERRED: 40e6, RETRANSMISSIONS: 40 };
  const calm = { DATA_TRANSFERRED: 10e6, RETRANSMISSIONS: 10 };
  return { current: [...rows('one', 'now', all, busy), ...rows('two', 'now', all, calm)],
    prior: [...rows('one', 'before', all, calm), ...rows('two', 'before', all.slice(-1), calm)] };
}

beforeEach(() => {
  vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two');
  vi.mocked(getFlowsWindowPair).mockImplementation(async (n) => pairOf(n));
});
afterEach(() => vi.unstubAllEnvs());

const ask = async (route: { GET: (req: Request) => Promise<Response> }, path: string) =>
  (await route.GET(new Request(`http://x/api/${path}`))).json();

it('is no anomaly by comparison, only by its rate', async () => {
  const { anomalies, insufficientPrior } = await ask(await import('./anomalies/route'), 'anomalies?buckets=12');
  expect(new Set(anomalies.map((a: { key: string; kind: string }) => `${a.key} ${a.kind}`)))
    .toEqual(new Set(['shop/cart@one spike', 'shop/cart@one retrans', 'shop/cart@two retrans']));
  expect(insufficientPrior).toBeUndefined();
});

it('is not among the movers', async () => {
  const body = await ask(await import('./analytics/movers/route'), 'analytics/movers?buckets=12');
  expect(body.dataTransferred.map((m: { key: string }) => m.key)).toEqual(['shop/cart@one']);
  const named = await ask(await import('./analytics/movers/route'), 'analytics/movers?buckets=12&named=1');
  expect(named.dataTransferred.map((m: { key: string }) => m.key)).toEqual(['shop/cart@one']);
});

it('is listed on the home for its rate alone, and said to be not compared', async () => {
  const body = await ask(await import('./attention/route'), 'attention');
  expect(body).toMatchObject({ compared: true, notCompared: ['two'] });
  expect(Object.fromEntries(body.items.map((i: { name: string; signals: { kind: string }[] }) => [i.name, i.signals.map((s) => s.kind).sort()])))
    .toEqual({ 'shop/cart@one': ['retrans', 'spike', 'spike'], 'shop/cart@two': ['retrans'] });
});

it('has no spike among the targets of the alerts', async () => {
  const { GET } = await import('./alerts/route');
  const { targets } = await (await GET(new Request('http://x/api/alerts'))).json();
  const spiking = targets.filter((i: { signals: { kind: string }[] }) => i.signals.some((s) => s.kind === 'spike'));
  expect(spiking.map((i: { name: string }) => i.name)).toEqual(['shop/cart@one']);
});
