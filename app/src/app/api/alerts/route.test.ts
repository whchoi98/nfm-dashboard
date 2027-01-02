import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getFlowsWindowPair } from '@/lib/ddb';
import type { FlowEdge } from '@/lib/types';
import { GET } from './route';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { send = send; },
  DescribeAlarmsCommand: class { constructor(readonly input: unknown) {} },
}));
vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn() }));
vi.mock('@/lib/ddb', () => ({
  getFlowsWindowPair: vi.fn(),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  getCollectionHistory: async () => [],
}));

const metrics = vi.mocked(getNfmMetrics);
const pair = vi.mocked(getFlowsWindowPair);
const service = { podNamespace: 'shop', serviceName: 'cart' };
const flow = (metric: FlowEdge['metric'], value: number, bucket: string): FlowEdge => ({
  edgeHash: 'h', monitor: 'm', metric, category: 'INTRA_AZ', bucket, value, unit: '',
  a: service, b: service, traversedConstructs: [] });
const window_ = (bytes: number, parts: number) => [flow('RETRANSMISSIONS', 100, 'b0'),
  ...Array.from({ length: parts }, (_, i) => flow('DATA_TRANSFERRED', bytes / parts, `b${i}`))];
const alarm = { AlarmName: 'nfm-dashboard-x', StateValue: 'ALARM' };

const get = async (query = '') => {
  const res = await GET(new Request(`http://x/api/alerts${query}`));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  send.mockReset().mockResolvedValue({ MetricAlarms: [alarm] });
  metrics.mockReset().mockResolvedValue({});
  pair.mockReset().mockResolvedValue({ current: [], prior: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it('unavailable is [] when CloudWatch answers and ["alarms","metrics"] when both calls fail', async () => {
  const ok = await get();
  expect(ok.body).toMatchObject({ events: [], targets: [], observed: false, unavailable: [] });
  expect(ok.body.alarms).toEqual([{ name: 'nfm-dashboard-x', stateValue: 'ALARM' }]);

  send.mockRejectedValue(new Error('denied'));
  metrics.mockRejectedValue(new Error('denied'));
  const down = await get();
  expect(down.status).toBe(200);
  expect(down.body).toMatchObject({ alarms: [], unavailable: ['alarms', 'metrics'] });
});

it('lists the alarms of the dashboard and of the incidents, and no other', async () => {
  const names = ['nfm-dashboard-x', 'nfm-incidents-collection', 'nfm-other'];
  send.mockResolvedValue({ MetricAlarms: names.map((AlarmName) => ({ AlarmName, StateValue: 'OK' })) });
  expect((await get()).body.alarms.map((a: { name: string }) => a.name)).toEqual(names.slice(0, 2));
  // One prefix for both, or CloudWatch would leave some out.
  expect(send.mock.calls[0][0].input).toMatchObject({ AlarmNamePrefix: 'nfm-' });
});

it('lists the targets of the operations home: the same hours, thresholds and severities', async () => {
  const at = (ip: string, bytes: number, events: number) => window_(bytes, 12).map((f) => ({
    ...f, value: f.metric === 'RETRANSMISSIONS' ? events : f.value, a: { ip, instanceId: 'i-0aa' }, b: {} }));
  // A few MB on one address of a busy instance: 50 events per GB there, 1.5 for the instance.
  pair.mockResolvedValue({ current: [...at('10.0.0.1', 2e6, 10), ...at('10.0.0.2', 7e9, 0), ...window_(1e9, 12)], prior: window_(1e9, 12) });
  const { body } = await get();
  const { GET: attention } = await import('../attention/route');
  const home = await (await attention(new Request('http://x/api/attention'))).json();
  expect(body.targets).toEqual(home.items);
  expect(body.targets.map((i: { name: string; severity: string }) => [i.name, i.severity])).toEqual([['shop/cart', 'critical']]);
  expect(body).toMatchObject({ observed: true, compared: true });
  expect((await get('?retrans=500')).body.targets).toEqual([]);
});

it('keeps the alarms of earlier pages when a later page fails', async () => {
  send.mockResolvedValueOnce({ MetricAlarms: [alarm], NextToken: 'next' })
    .mockRejectedValue(new Error('throttled'));
  const { body } = await get();
  expect(body.alarms).toEqual([{ name: 'nfm-dashboard-x', stateValue: 'ALARM' }]);
  expect(body.unavailable).toEqual(['alarms']);
});

it('with ?cluster= lists the monitors of this cluster alone', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green,nfm-vpc-all');
  const health = (monitor: string) => [`HealthIndicator:${monitor}`, { monitor, metric: 'HealthIndicator', timestamps: ['t'], values: [1] }];
  metrics.mockResolvedValue(Object.fromEntries(['nfm-eks-blue', 'nfm-eks-green', 'nfm-vpc-all'].map(health)));
  const degraded = async (query: string) => (await get(query)).body.events.map((e: { label: string; cluster?: string }) => [e.label, e.cluster]);
  expect(await degraded('')).toEqual([['nfm-eks-blue', 'blue'], ['nfm-eks-green', 'green'], ['nfm-vpc-all', undefined]]);
  expect(await degraded('?cluster=blue')).toEqual([['nfm-eks-blue', 'blue']]);
  // The alarms belong to the whole dashboard.
  expect((await get('?cluster=blue')).body.alarms).toHaveLength(1);
  vi.unstubAllEnvs();
});

it('still answers 500 when DynamoDB fails', async () => {
  pair.mockRejectedValue(new Error('ddb down'));
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
});

it('with ?cluster= lists the targets of this cluster and says whether it was compared', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green');
  const of = (cluster: string, parts: number) => window_(1e9, parts).map((f) => ({
    ...f, monitor: `nfm-eks-${cluster}`, a: { ...service, cluster }, b: { ...service, cluster } }));
  pair.mockResolvedValue({ current: [...of('blue', 12), ...of('green', 12)], prior: [...of('blue', 12), ...of('green', 1)] });
  const names = (body: { targets: { name: string }[] }) => body.targets.map((i) => i.name);
  const all = (await get()).body;
  expect(names(all)).toEqual(['shop/cart@blue', 'shop/cart@green']);
  expect(all).toMatchObject({ observed: true, compared: true, notCompared: ['green'], silent: [], hidden: 0 });
  const blue = (await get('?cluster=blue')).body;
  expect(names(blue)).toEqual(['shop/cart@blue']);
  expect(blue).toMatchObject({ observed: true, compared: true, notCompared: [], silent: [], hidden: 1 });
  expect((await get('?cluster=green')).body).toMatchObject({ observed: true, compared: false });
  expect((await get('?cluster=other')).body).toMatchObject({ targets: [], observed: false });

  // A monitor without a flow in both hours is in neither window.
  pair.mockResolvedValue({ current: of('blue', 12), prior: of('blue', 12) });
  expect((await get()).body).toMatchObject({ observed: true, compared: true, notCompared: [], silent: ['green'] });
  vi.unstubAllEnvs();
});
