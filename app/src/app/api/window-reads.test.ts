// Which routes read the traversed components: they are more than half of every row.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as ddb from '@/lib/ddb';

vi.mock('@/lib/ddb', async (original) => ({
  ...(await original<typeof ddb>()),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  getFlowsWindow: vi.fn(async () => []),
  getFlowsWindowPair: vi.fn(async () => ({ current: [], prior: [] })),
}));
vi.mock('@/lib/cw-metrics', async (original) => ({
  ...(await original<typeof import('@/lib/cw-metrics')>()),
  getNfmMetrics: vi.fn(async () => []),
}));

const window7d = vi.mocked(ddb.getFlowsWindow);
const pair7d = vi.mocked(ddb.getFlowsWindowPair);
const routes = {
  'analytics/cost': () => import('./analytics/cost/route'),
  'analytics/efficiency': () => import('./analytics/efficiency/route'),
  'analytics/latency': () => import('./analytics/latency/route'),
  'analytics/movers': () => import('./analytics/movers/route'),
  'analytics/reliability': () => import('./analytics/reliability/route'),
  'analytics/scorecard': () => import('./analytics/scorecard/route'),
  'cost-explorer': () => import('./cost-explorer/route'),
  anomalies: () => import('./anomalies/route'),
  network: () => import('./network/route'),
  'analytics/dependencies': () => import('./analytics/dependencies/route'),
  home: () => import('./home/route'),
};
const NEEDS_PATHS = ['analytics/dependencies', 'home'];

describe('flow windows of the routes', () => {
  beforeEach(() => { window7d.mockClear(); pair7d.mockClear(); });

  it.each(Object.keys(routes) as (keyof typeof routes)[])('%s', async (name) => {
    const { GET } = await routes[name]();
    const res = await GET(new Request(`http://localhost/api/${name}?buckets=2016`));
    expect(res.status).toBe(200);
    const calls = [...window7d.mock.calls, ...pair7d.mock.calls];
    expect(calls).toEqual([NEEDS_PATHS.includes(name) ? [2016] : [2016, { paths: false }]]);
  });
});
