import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { getFlowsWindow } from '@/lib/ddb';
import { GET } from './route';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { send = send; },
  DescribeAlarmsCommand: class {},
}));
vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn() }));
vi.mock('@/lib/ddb', () => ({
  getFlowsWindow: vi.fn(),
  getFlowsWindowPair: async () => ({ current: [], prior: [] }),
  getCollectionHistory: async () => [],
}));

const metrics = vi.mocked(getNfmMetrics);
const flows = vi.mocked(getFlowsWindow);
const alarm = { AlarmName: 'nfm-dashboard-x', StateValue: 'ALARM' };

const get = async () => {
  const res = await GET();
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  send.mockReset().mockResolvedValue({ MetricAlarms: [alarm] });
  metrics.mockReset().mockResolvedValue({});
  flows.mockReset().mockResolvedValue([]);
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
