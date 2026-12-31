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
  'topology/map': () => import('./topology/map/route'),
  'analytics/dependencies': () => import('./analytics/dependencies/route'),
  home: () => import('./home/route'),
};
const NEEDS_PATHS = ['analytics/dependencies', 'home'];
/** Routes with a table per monitor: only that table may count a flow once per monitor. */
const PER_MONITOR = ['analytics/scorecard', 'cost-explorer'];

describe('flow windows of the routes', () => {
  beforeEach(() => { window7d.mockClear(); pair7d.mockClear(); });

  it.each(Object.keys(routes) as (keyof typeof routes)[])('%s', async (name) => {
    const { GET } = await routes[name]();
    const res = await GET(new Request(`http://localhost/api/${name}?buckets=2016`));
    expect(res.status).toBe(200);
    const calls = [...window7d.mock.calls, ...pair7d.mock.calls];
    const own = [2016, { ...(NEEDS_PATHS.includes(name) ? {} : { paths: false }), cluster: null }];
    expect(calls).toEqual(PER_MONITOR.includes(name) ? [own, [2016, { paths: false, cluster: null, everyMonitor: true }]] : [own]);
  });

  it.each(Object.keys(routes) as (keyof typeof routes)[])('%s reads the flows of the chosen cluster only', async (name) => {
    const { GET } = await routes[name]();
    await GET(new Request(`http://localhost/api/${name}?buckets=12&cluster=eks-one&src=monitor`));
    const calls = [...window7d.mock.calls, ...pair7d.mock.calls];
    expect(calls.length).toBeGreaterThan(0);
    for (const [, options] of calls) expect(options).toMatchObject({ cluster: 'eks-one' });
  });

  it.each(['src', 'dst'])('network reads every report for a table per monitor (%s)', async (side) => {
    const { GET } = await routes.network();
    await GET(new Request(`http://localhost/api/network?buckets=2016&${side}=monitor`));
    expect(window7d.mock.calls).toEqual([
      [2016, { paths: false, cluster: null }], [2016, { paths: false, cluster: null, everyMonitor: true }]]);
  });

  // The second read has to join the first one: after a new cycle in between it would load the window again.
  it.each(['cost-explorer', 'analytics/scorecard', 'network'] as const)('%s asks for both windows at once', async (name) => {
    let release!: () => void;
    const loading = new Promise<never[]>((resolve) => { release = () => resolve([]); });
    window7d.mockReturnValueOnce(loading);
    const { GET } = await routes[name]();
    const res = GET(new Request(`http://localhost/api/${name}?buckets=2016&src=monitor`));
    await new Promise((resolve) => setTimeout(resolve));
    expect(window7d).toHaveBeenCalledTimes(2);
    release();
    expect((await res).status).toBe(200);
  });
});
