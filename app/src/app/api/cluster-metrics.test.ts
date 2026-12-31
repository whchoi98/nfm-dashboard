// The routes that read CloudWatch, for all monitors of the configuration and for one cluster.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/ddb', () => ({ getFlowsWindow: async () => [], getCollectionStatus: async () => null, getCoverage: async () => null }));
vi.mock('@/lib/cw-metrics', async (original) => ({
  ...(await original<typeof import('@/lib/cw-metrics')>()),
  getNfmMetrics: async () => {
    const at = ['2026-12-31T10:00:00.000Z'];
    const values: Record<string, Record<string, number>> = {
      'nfm-vpc-all': { HealthIndicator: 0, Timeouts: 10, RoundTripTime: 5 },
      'nfm-eks-one': { HealthIndicator: 0, Timeouts: 4, RoundTripTime: 1 },
      'nfm-eks-two': { HealthIndicator: 1, Timeouts: 3, RoundTripTime: 9 },
      'somebody-elses': { HealthIndicator: 1, Timeouts: 1000, RoundTripTime: 0.1 },
    };
    return Object.fromEntries(Object.entries(values).flatMap(([monitor, metrics]) =>
      Object.entries(metrics).map(([metric, v]) => [`${metric}:${monitor}`, { metric, monitor, timestamps: at, values: [v] }])));
  },
}));

beforeEach(() => vi.stubEnv('MONITORS', 'nfm-vpc-all=,nfm-eks-one=one=nfm-vpc-all,nfm-eks-two=two'));
afterEach(() => vi.unstubAllEnvs());

const ask = async (route: { GET: (req: Request) => Promise<Response> }, query = '') =>
  (await route.GET(new Request(`http://x/api${query}`))).json();

it('kpis: the monitors of the configuration, what overlaps once; one cluster with its own monitor alone', async () => {
  const route = await import('./kpis/route');
  const all = await ask(route);
  expect(all.kpis.timeouts.value).toBe(13);
  expect(all).toMatchObject({ nhi: 1, rttP95: 9 });
  const one = await ask(route, '?cluster=one');
  expect(one.kpis).toMatchObject({ timeouts: { value: 4 }, rtt: { value: 1 } });
  expect(one.nhi).toBe(0);
  expect((await ask(route, '?cluster=gone')).kpis.timeouts.value).toBeNull();
});

it('rtt per monitor', async () => {
  const route = await import('./analytics/latency/monitors/route');
  const names = async (query = '') => (await ask(route, query)).monitors.map((m: { name: string }) => m.name);
  expect(await names()).toEqual(['nfm-eks-two', 'nfm-vpc-all', 'nfm-eks-one']);
  expect(await names('?cluster=one')).toEqual(['nfm-eks-one']);
});

it('health in the reliability and in the scorecard', async () => {
  const reliability = await import('./analytics/reliability/route');
  const nhi = async (query = '') => (await ask(reliability, query)).nhi.points.map((p: { v: number }) => p.v);
  expect(await nhi('?cluster=one')).toEqual([0]);
  expect(await nhi('?cluster=two')).toEqual([1]);
  const scorecard = await import('./analytics/scorecard/route');
  expect(JSON.stringify(await ask(scorecard))).not.toContain('somebody-elses');
  expect(JSON.stringify(await ask(scorecard, '?cluster=one'))).not.toContain('nfm-eks-two');
});

it('the list of the monitors keeps those that nobody collects, but not in the view of a cluster', async () => {
  const route = await import('./monitors/route');
  const names = async (query = '') => (await ask(route, query)).monitors.map((m: { name: string }) => m.name).sort();
  expect(await names()).toEqual(['nfm-eks-one', 'nfm-eks-two', 'nfm-vpc-all', 'somebody-elses']);
  expect(await names('?cluster=two')).toEqual(['nfm-eks-two']);
});
