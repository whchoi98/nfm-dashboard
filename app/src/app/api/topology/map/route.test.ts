import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { FlowEdge } from '@/lib/types';
import { getFlowsWindow, windowPlan } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({
  getFlowsWindow: vi.fn(),
  windowPlan: vi.fn(() => ({ parts: [], buckets: [], windowSeconds: 4200 })),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  lensCacheKey: (route: string, url: string) => `${route}?${new URL(url).searchParams}`,
}));

const read = vi.mocked(getFlowsWindow);
const monitors = process.env.MONITORS;

const flow = (category: FlowEdge['category'], namespace = 'shop'): FlowEdge => ({
  edgeHash: `h-${category}-${namespace}`, monitor: 'nfm-eks-demo', metric: 'DATA_TRANSFERRED', category,
  bucket: 'b0', value: 100, unit: 'Bytes',
  a: { podNamespace: namespace, serviceName: 'cart', vpcId: 'vpc-a', ip: '10.0.0.1' },
  b: { podNamespace: 'data', serviceName: 'redis', vpcId: 'vpc-a', ip: '10.0.0.2' },
});

const get = async (query = '') => {
  const res = await GET(new Request(`http://x/api/topology/map${query}`));
  return { status: res.status, body: await res.json() };
};
const ids = (body: { cards: { id: string }[] }) => body.cards.map((c) => c.id);

beforeEach(() => {
  read.mockReset();
  read.mockResolvedValue([flow('INTRA_AZ'), flow('INTER_AZ', 'web')]);
  process.env.MONITORS = 'nfm-eks-demo=eks-demo';
});
afterAll(() => {
  if (monitors === undefined) delete process.env.MONITORS;
  else process.env.MONITORS = monitors;
});

it('reads the window without paths and reports its seconds', async () => {
  const { status, body } = await get('?buckets=13');
  expect(status).toBe(200);
  expect(read).toHaveBeenCalledWith(13, { paths: false, cluster: null });
  expect(windowPlan).toHaveBeenCalledWith(13);
  expect(body.windowSeconds).toBe(4200);
  expect(body.links).toHaveLength(2);
});

it('takes the cluster of a card from MONITORS', async () => {
  const { body } = await get();
  expect(ids(body)).toContain('ns:eks-demo/shop/cart');
});

it('filters by category and by namespace', async () => {
  expect(ids((await get('?category=INTER_AZ')).body)).toEqual(['ns:eks-demo/data/redis', 'ns:eks-demo/web/cart']);
  expect(ids((await get('?namespace=shop')).body)).toEqual(['ns:eks-demo/data/redis', 'ns:eks-demo/shop/cart']);
  expect(ids((await get('?namespace=all&category=all')).body)).toHaveLength(3);
});

it('answers 500 when the flows cannot be read', async () => {
  read.mockRejectedValue(new Error('throttled'));
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
  log.mockRestore();
});
