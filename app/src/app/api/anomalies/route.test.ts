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

it('knows an instance by its ID, also where a flow has only the address', async () => {
  const at = (flows: FlowEdge[], e: FlowEdge['a']) => flows.map((f) => ({ ...f, a: e, b: e }));
  read.mockResolvedValue({ current: at(window_(current, 12), { ip: '10.0.0.1' }), prior: at(window_(prior, 12), { ip: '10.0.0.1', instanceId: 'i-0aa' }) });
  const { body } = await get(12);
  expect(new Set(body.anomalies.map((a: { key: string; label: string }) => `${a.key} ${a.label}`))).toEqual(new Set(['i-0aa i-0aa (10.0.0.1)']));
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

it('has the rates behind the anomalies, under the same keys', async () => {
  read.mockResolvedValue({ current: window_(current, 12), prior: window_(prior, 12) });
  const { body } = await get(12);
  expect(body.rates).toEqual({ total: 1, points: [expect.objectContaining({ key: body.anomalies[0].key, bytes: 1e9, retransmissions: 12, retransRate: 12, timeouts: 0 })] });
});

it('says which clusters report a target', async () => {
  vi.stubEnv('MONITORS', 'm=blue');
  read.mockResolvedValue({ current: window_(current, 12), prior: window_(prior, 12) });
  expect((await get(12)).body.anomalies.map((a: { clusters?: string[] }) => a.clusters)).toEqual([['blue'], ['blue']]);
  vi.unstubAllEnvs();
});
