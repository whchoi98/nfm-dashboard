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

const service = { podNamespace: 'shop', serviceName: 'cart' };
const flow = (metric: FlowEdge['metric'], value: number, bucket = 'b0'): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric, category: 'INTRA_AZ', bucket, value, unit: '',
  a: service, b: service, traversedConstructs: [] });
const window_ = (flows: FlowEdge[], parts: number) =>
  [...flows, ...Array.from({ length: parts }, (_, i) => flow('DATA_TRANSFERRED', 0, `b${i}`))];
const current = [flow('DATA_TRANSFERRED', 1e9), flow('RETRANSMISSIONS', 12)];
const prior = [flow('DATA_TRANSFERRED', 100e6)];

const get = async (buckets: number) => {
  const body = await (await GET(new Request(`http://x/api/anomalies?buckets=${buckets}`))).json();
  return { kinds: body.anomalies.map((a: { kind: string }) => a.kind).sort(), body };
};

beforeEach(() => read.mockReset());

it('compares two complete windows', async () => {
  read.mockResolvedValue({ current: window_(current, 12), prior: window_(prior, 12) });
  const { kinds, body } = await get(12);
  expect(kinds).toEqual(['retrans', 'spike']);
  expect(body.insufficientPrior).toBeUndefined();
});

it('keeps the threshold rows and says so when a short window is partial', async () => {
  read.mockResolvedValue({ current: window_(current, 12), prior: window_(prior, 3) });
  const { kinds, body } = await get(12);
  expect(kinds).toEqual(['retrans']);
  expect(body.insufficientPrior).toBe(true);
});

it('checks nothing over 36 buckets when either window is partial', async () => {
  read.mockResolvedValue({ current: window_(current, 4), prior: window_(prior, 24) });
  expect((await get(288)).body).toEqual({ anomalies: [], insufficientPrior: true });
});
