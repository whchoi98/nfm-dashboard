import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FlowEdge } from '@/lib/types';
import { getFlowsWindow } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({
  getFlowsWindow: vi.fn(),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  lensCacheKey: (route: string, url: string) => `${route}?${new URL(url).searchParams}`,
  windowPlan: (n: number) => ({ windowSeconds: n * 300 }),
}));

const read = vi.mocked(getFlowsWindow);

const flow = (ns: string, category: FlowEdge['category'], value: number): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED', category, bucket: '2026-12-30T11:55:00Z',
  value, unit: 'Bytes', a: { podNamespace: ns, serviceName: 's' }, b: {}, traversedConstructs: [] });

const get = async (query: string) => {
  const res = await GET(new Request(`http://x/api/home${query}`));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  read.mockReset();
  read.mockResolvedValue([flow('shop', 'INTER_AZ', 10), flow('shop', 'INTRA_AZ', 20), flow('pay', 'INTER_AZ', 40)]);
});
afterEach(() => vi.restoreAllMocks());

it('?view=abc is served as network', async () => {
  expect((await get('?view=abc')).body.view).toBe('network');
  expect((await get('')).body.view).toBe('network');
});

it('the payload echoes view and buckets', async () => {
  const { status, body } = await get('?view=kubernetes&buckets=36');
  expect(status).toBe(200);
  expect(body).toMatchObject({ view: 'kubernetes', buckets: 36 });
  expect(read).toHaveBeenCalledWith(36);
});

it('filters by namespace and category before ranking', async () => {
  const { body } = await get('?view=kubernetes&namespace=shop&category=INTER_AZ');
  expect(body.namespaces.rows).toHaveLength(1);
  expect(body.namespaces.rows[0]).toMatchObject({ name: 'shop', total: 10 });
});

it('answers 500 without detail when the flow read fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  read.mockRejectedValue(new Error('ddb down'));
  expect(await get('')).toEqual({ status: 500, body: { error: 'internal error' } });
});
