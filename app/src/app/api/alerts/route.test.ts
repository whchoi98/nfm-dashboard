import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getFlowsWindow, getFlowsWindowPair } from '@/lib/ddb';
import type { FlowEdge } from '@/lib/types';
import { GET } from './route';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { send = send; },
  DescribeAlarmsCommand: class { constructor(readonly input: unknown) {} },
}));
vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn() }));
vi.mock('@/lib/ddb', () => ({
  getFlowsWindow: vi.fn(),
  getFlowsWindowPair: vi.fn(),
  getCollectionHistory: async () => [],
}));

const metrics = vi.mocked(getNfmMetrics);
const flows = vi.mocked(getFlowsWindow);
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
  flows.mockReset().mockResolvedValue([]);
  pair.mockReset().mockResolvedValue({ current: [], prior: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it('unavailable is [] when CloudWatch answers and ["alarms","metrics"] when both calls fail', async () => {
  const ok = await get();
  expect(ok.body).toMatchObject({ events: [], composite: [], unavailable: [] });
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

it('names an instance by its ID and its address, as the operations home does', async () => {
  const at = (e: FlowEdge['a']) => window_(1e9, 6).map((f) => ({ ...f, a: e, b: e }));
  flows.mockResolvedValue([...at({ ip: '10.0.0.1' }), ...at({ ip: '10.0.0.1', instanceId: 'i-0aa' })]);
  pair.mockResolvedValue({ current: at({ ip: '10.0.0.1' }), prior: window_(10e9, 6).map((f) => ({ ...f, a: { ip: '10.0.0.1', instanceId: 'i-0aa' }, b: {} })) });
  const { body } = await get();
  expect(body.events.filter((e: { kind: string }) => e.kind === 'breach').map((e: { id: string; label: string }) => [e.id, e.label]))
    .toEqual([['breach:i-0aa (10.0.0.1)', 'i-0aa (10.0.0.1)']]);
  expect(body.composite.map((r: { label: string }) => r.label)).toEqual(['i-0aa (10.0.0.1)']);
});

it('keeps the alarms of earlier pages when a later page fails', async () => {
  send.mockResolvedValueOnce({ MetricAlarms: [alarm], NextToken: 'next' })
    .mockRejectedValue(new Error('throttled'));
  const { body } = await get();
  expect(body.alarms).toEqual([{ name: 'nfm-dashboard-x', stateValue: 'ALARM' }]);
  expect(body.unavailable).toEqual(['alarms']);
});

it('with ?cluster= looks at the flows and the monitors of this cluster alone', async () => {
  vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green,nfm-vpc-all');
  const health = (monitor: string) => [`HealthIndicator:${monitor}`, { monitor, metric: 'HealthIndicator', timestamps: ['t'], values: [1] }];
  metrics.mockResolvedValue(Object.fromEntries(['nfm-eks-blue', 'nfm-eks-green', 'nfm-vpc-all'].map(health)));
  const degraded = async (query: string) => (await get(query)).body.events.map((e: { label: string; cluster?: string }) => [e.label, e.cluster]);
  expect(await degraded('')).toEqual([['nfm-eks-blue', 'blue'], ['nfm-eks-green', 'green'], ['nfm-vpc-all', undefined]]);
  expect(await degraded('?cluster=blue')).toEqual([['nfm-eks-blue', 'blue']]);
  expect(flows.mock.lastCall?.[1]).toMatchObject({ cluster: 'blue' });
  expect(pair.mock.lastCall?.[1]).toMatchObject({ cluster: 'blue' });
  // The alarms belong to the whole dashboard.
  expect((await get('?cluster=blue')).body.alarms).toHaveLength(1);
  vi.unstubAllEnvs();
});

it('still answers 500 when DynamoDB fails', async () => {
  flows.mockRejectedValue(new Error('ddb down'));
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
});

it('lists composite conditions only for comparable windows and says when it could not', async () => {
  pair.mockResolvedValue({ current: window_(1e9, 6), prior: window_(10e9, 6) });
  const full = await get();
  expect(full.body.compared).toBe(true);
  expect(full.body.composite).toHaveLength(1);

  pair.mockResolvedValue({ current: window_(1e9, 2), prior: window_(10e9, 6) });
  expect((await get()).body).toMatchObject({ composite: [], compared: false });
});

it('derives no spike event from windows it cannot compare; other events stay', async () => {
  const rising = (parts: number) => [flow('RETRANSMISSIONS', 100, 'b0'),
    ...window_(1e9, parts).slice(1)];
  const before = [flow('RETRANSMISSIONS', 10, 'b0'), ...window_(1e9, 6).slice(1)];
  flows.mockResolvedValue(rising(6));
  const kinds = async () => (await get()).body.events.map((e: { kind: string }) => e.kind);

  pair.mockResolvedValue({ current: rising(6), prior: before });
  expect(await kinds()).toContain('spike');

  pair.mockResolvedValue({ current: rising(2), prior: before });
  const partial = await kinds();
  expect(partial).not.toContain('spike');
  expect(partial).toContain('breach');
});
