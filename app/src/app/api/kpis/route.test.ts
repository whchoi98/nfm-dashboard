import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics, type NfmSeries } from '@/lib/cw-metrics';
import { getCollectionStatus, getCoverage, getFlowsWindow } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/cw-metrics', async (original) => ({
  ...(await original<typeof import('@/lib/cw-metrics')>()),
  getNfmMetrics: vi.fn(),
}));
vi.mock('@/lib/ddb', () => ({
  getCollectionStatus: vi.fn(),
  getCoverage: vi.fn(),
  getFlowsWindow: vi.fn(),
}));

const metrics = vi.mocked(getNfmMetrics);
const now = Date.parse('2026-12-30T12:07:00Z');
const status = { cycleTs: '2026-12-30T12:05:00Z',
  stats: { started: 1, succeeded: 1, failed: 0, throttled: 0, rows: 3 } };
const coverage = { standalone: [], eksNodeCount: 4 };

const series = (metric: string, timestamps: string[], values: number[]): Record<string, NfmSeries> =>
  ({ [`${metric}:a`]: { metric, monitor: 'a', timestamps, values } });

const hours = ['2026-12-30T10:00:00.000Z', '2026-12-30T11:00:00.000Z', '2026-12-30T12:00:00.000Z'];
const hourly = {
  ...series('DataTransferred', hours, [1200, 3600, 60]),
  ...series('Retransmissions', hours, [10, 20, 3]),
  ...series('HealthIndicator', hours, [1, 1, 1]),
};
const recent = series('HealthIndicator', ['2026-12-30T12:00:00.000Z'], [0]);

/** Answer each CloudWatch call by its period, as the route makes up to two. */
const answer = (byPeriod: { 300?: Record<string, NfmSeries>; 3600?: Record<string, NfmSeries> }) => {
  metrics.mockImplementation(async (_minutes, opts) => {
    const result = byPeriod[opts?.periodSeconds ?? 300];
    if (!result) throw new Error('denied');
    return result;
  });
};

const get = async (query = '') => {
  const res = await GET(new Request(`http://x/api/kpis${query}`));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  metrics.mockReset();
  vi.mocked(getCollectionStatus).mockReset().mockResolvedValue(status);
  vi.mocked(getCoverage).mockReset().mockResolvedValue(coverage);
  vi.mocked(getFlowsWindow).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('defaults to 1 h with one 5-minute call that gives KPIs, NHI and traffic', async () => {
  const t = ['2026-12-30T11:55:00.000Z', '2026-12-30T12:00:00.000Z'];
  answer({ 300: { ...series('DataTransferred', t, [100, 300]), ...series('HealthIndicator', t, [0, 1]) } });
  const { status: code, body } = await get();
  expect(code).toBe(200);
  expect(metrics.mock.calls).toEqual([[60, { periodSeconds: 300, now }]]);
  expect(body).toMatchObject({ buckets: 12, nhi: 1, metricsAvailable: true, status, coverage });
  expect(body.kpis.dataTransferred).toEqual({ value: 200, deltaPct: 200, spark: [100, 300] });
  expect(body.traffic).toEqual([{ label: 'a', points: [{ t: t[0], v: 100 }, { t: t[1], v: 300 }] }]);
});

it('288 buckets: nhi comes from the 5-minute call, not from the hourly maximum', async () => {
  answer({ 300: recent, 3600: hourly });
  const { body } = await get('?buckets=288');
  expect(metrics.mock.calls).toEqual([
    [1440, { periodSeconds: 3600, now }],
    [60, { periodSeconds: 300, now }],
  ]);
  expect(body).toMatchObject({ buckets: 288, nhi: 0, metricsAvailable: true });
  // bytes per 5 minutes, without the hour in progress
  expect(body.kpis.dataTransferred).toEqual({ value: 200, deltaPct: 200, spark: [100, 300] });
  expect(body.kpis.retransmissions.value).toBe(33);
  expect(body.traffic).toEqual([{ label: 'a', points: [{ t: hours[0], v: 100 }, { t: hours[1], v: 300 }] }]);
});

it('switches to hourly data above 36 buckets, not at 36', async () => {
  answer({ 300: recent, 3600: hourly });
  await get('?buckets=36');
  expect(metrics.mock.calls).toEqual([[180, { periodSeconds: 300, now }]]);
  metrics.mockClear();
  await get('?buckets=37');
  expect(metrics.mock.calls).toEqual([
    [185, { periodSeconds: 3600, now }],
    [60, { periodSeconds: 300, now }],
  ]);
});

it('CloudWatch failure → 200, metricsAvailable false, every KPI value null, status and coverage present', async () => {
  answer({});
  const { status: code, body } = await get();
  expect(code).toBe(200);
  expect(body).toMatchObject({ metricsAvailable: false, nhi: null, rttP50: null, rttP95: null,
    traffic: [], status, coverage });
  for (const kpi of Object.values(body.kpis)) expect(kpi).toEqual({ value: null, deltaPct: null, spark: [] });
  expect(console.error).toHaveBeenCalledTimes(1);
  expect(console.error).toHaveBeenCalledWith('[api/kpis]', expect.any(Error));
});

it('long range: keeps the hourly values when only the 5-minute call fails', async () => {
  answer({ 3600: hourly });
  const { body } = await get('?buckets=288');
  expect(body).toMatchObject({ metricsAvailable: false, nhi: null });
  expect(body.kpis.dataTransferred.value).toBe(200);
  expect(body.traffic).toHaveLength(1);
  expect(console.error).toHaveBeenCalledTimes(1);
});

it('long range: keeps the nhi when only the hourly call fails', async () => {
  answer({ 300: recent });
  const { body } = await get('?buckets=288');
  expect(body).toMatchObject({ metricsAvailable: false, nhi: 0, traffic: [] });
  for (const kpi of Object.values(body.kpis)) expect(kpi).toMatchObject({ value: null });
  expect(console.error).toHaveBeenCalledTimes(1);
});

it('no metrics yet and no collection record is not a failure', async () => {
  answer({ 300: {} });
  vi.mocked(getCollectionStatus).mockResolvedValue(null);
  const { body } = await get();
  expect(body).toMatchObject({ metricsAvailable: true, nhi: null, status: null, traffic: [] });
  expect(body.kpis.timeouts.value).toBeNull();
});

it('DynamoDB failure → 500', async () => {
  answer({ 300: {} });
  vi.mocked(getCollectionStatus).mockRejectedValue(new Error('throttled'));
  expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
});

it('does not read flows', async () => {
  answer({ 300: recent, 3600: hourly });
  await get('?buckets=2016');
  await get('?buckets=36');
  expect(getFlowsWindow).not.toHaveBeenCalled();
});
