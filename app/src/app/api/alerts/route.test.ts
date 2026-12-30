import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getFlowsWindow, getFlowsWindowPair } from '@/lib/ddb';
import type { FlowEdge } from '@/lib/types';
import { GET } from './route';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { send = send; },
  DescribeAlarmsCommand: class {},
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

const get = async () => {
  const res = await GET();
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

it('keeps the alarms of earlier pages when a later page fails', async () => {
  send.mockResolvedValueOnce({ MetricAlarms: [alarm], NextToken: 'next' })
    .mockRejectedValue(new Error('throttled'));
  const { body } = await get();
  expect(body.alarms).toEqual([{ name: 'nfm-dashboard-x', stateValue: 'ALARM' }]);
  expect(body.unavailable).toEqual(['alarms']);
});

it('still answers 500 when DynamoDB fails', async () => {
  flows.mockRejectedValue(new Error('ddb down'));
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
});

it('lists composite conditions only for comparable windows and says when it could not', async () => {
  pair.mockResolvedValue({ current: window_(1e9, 6), prior: window_(10e9, 6) });
  const full = await get();
  expect(full.body.compositeCompared).toBe(true);
  expect(full.body.composite).toHaveLength(1);

  pair.mockResolvedValue({ current: window_(1e9, 2), prior: window_(10e9, 6) });
  expect((await get()).body).toMatchObject({ composite: [], compositeCompared: false });
});
