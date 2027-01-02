import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { CloudWatchClient, ListMetricsCommand, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { getHealthIndicators, getNfmMetrics, hourlyToFiveMinuteMean, isNfmMetricsCached, listMonitorNames, resetNfmMetricsCache,
  type NfmSeries } from './cw-metrics';

const cwMock = mockClient(CloudWatchClient);

beforeEach(() => { cwMock.reset(); resetNfmMetricsCache(); });

const ARN = 'arn:aws:networkflowmonitor:ap-northeast-2:123456789012:monitor/nfm-vpc-all';

describe('getNfmMetrics', () => {
  it('discovers dimensions via ListMetrics and returns series keyed by metric+monitor', async () => {
    cwMock.on(ListMetricsCommand).resolves({
      Metrics: [
        { Namespace: 'AWS/NetworkFlowMonitor', MetricName: 'DataTransferred',
          Dimensions: [{ Name: 'MonitorId', Value: ARN }] },
        { Namespace: 'AWS/NetworkFlowMonitor', MetricName: 'RoundTripTime',
          Dimensions: [{ Name: 'MonitorId', Value: ARN }] },
      ],
    });
    const t = new Date('2026-07-08T11:45:00Z');
    cwMock.on(GetMetricDataCommand).resolves({
      MetricDataResults: [
        { Id: 'm0', Timestamps: [t], Values: [1024] },
        { Id: 'm1', Timestamps: [t], Values: [1.5] },
      ],
    });

    const out = await getNfmMetrics(60);

    expect(Object.keys(out).sort()).toEqual([
      'DataTransferred:nfm-vpc-all',
      'RoundTripTime:nfm-vpc-all',
    ]);
    expect(out['DataTransferred:nfm-vpc-all'].values).toEqual([1024]);
    expect(out['DataTransferred:nfm-vpc-all'].timestamps).toEqual(['2026-07-08T11:45:00.000Z']);
    expect(out['RoundTripTime:nfm-vpc-all'].monitor).toBe('nfm-vpc-all');

    // GetMetricData must reuse the discovered dimensions verbatim (MonitorId, not MonitorName)
    const gmd = cwMock.commandCalls(GetMetricDataCommand)[0].args[0].input;
    const q0 = gmd.MetricDataQueries?.[0];
    expect(q0?.MetricStat?.Period).toBe(300);
    expect(q0?.MetricStat?.Metric?.Dimensions).toEqual([{ Name: 'MonitorId', Value: ARN }]);
  });

  it('returns empty object and skips GetMetricData when no metrics exist', async () => {
    cwMock.on(ListMetricsCommand).resolves({ Metrics: [] });
    const out = await getNfmMetrics();
    expect(out).toEqual({});
    expect(cwMock.commandCalls(GetMetricDataCommand)).toHaveLength(0);
  });
});

describe('getNfmMetrics period and window', () => {
  const now = Date.parse('2026-12-30T12:07:00Z');
  const request = async (...args: Parameters<typeof getNfmMetrics>) => {
    cwMock.reset();
    resetNfmMetricsCache();
    cwMock.on(ListMetricsCommand).resolves({ Metrics: [{ Namespace: 'AWS/NetworkFlowMonitor',
      MetricName: 'DataTransferred', Dimensions: [{ Name: 'MonitorId', Value: ARN }] }] });
    cwMock.on(GetMetricDataCommand).resolves({ MetricDataResults: [] });
    await getNfmMetrics(...args);
    const input = cwMock.commandCalls(GetMetricDataCommand)[0].args[0].input;
    return { start: input.StartTime?.toISOString(), end: input.EndTime?.toISOString(),
      period: input.MetricDataQueries?.[0].MetricStat?.Period };
  };

  it('uses Period 300 for 36 buckets and 3600 for 288 with an hour-aligned StartTime', async () => {
    expect(await request(36 * 5, { periodSeconds: 300, now })).toEqual({
      start: '2026-12-30T09:07:00.000Z', end: '2026-12-30T12:07:00.000Z', period: 300 });
    // 24 closed hours plus the one in progress
    expect(await request(288 * 5, { periodSeconds: 3600, now })).toEqual({
      start: '2026-12-29T12:00:00.000Z', end: '2026-12-30T12:07:00.000Z', period: 3600 });
  });

  it('without opts asks for the last `minutes` at Period 300, as before', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    try {
      expect(await request()).toEqual({
        start: '2026-12-30T11:07:00.000Z', end: '2026-12-30T12:07:00.000Z', period: 300 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('hourlyToFiveMinuteMean', () => {
  const series = (metric: string, values: number[]): NfmSeries => ({ metric, monitor: 'a',
    timestamps: values.map((_, i) => `2026-12-30T1${i}:00:00.000Z`), values });

  it('hourly DataTransferred of 1200 becomes 100; Retransmissions stay unchanged', () => {
    const input = {
      'DataTransferred:a': series('DataTransferred', [1200, 2400]),
      'Retransmissions:a': series('Retransmissions', [1200]),
      'Timeouts:a': series('Timeouts', [24]),
      'RoundTripTime:a': series('RoundTripTime', [500]),
    };
    const out = hourlyToFiveMinuteMean(input);
    expect(out['DataTransferred:a']).toEqual(series('DataTransferred', [100, 200]));
    expect(out['Retransmissions:a'].values).toEqual([1200]);
    expect(out['Timeouts:a'].values).toEqual([24]);
    expect(out['RoundTripTime:a'].values).toEqual([500]);
    expect(input['DataTransferred:a'].values).toEqual([1200, 2400]); // input untouched
  });
});

describe('getNfmMetrics sharing', () => {
  const now = Date.parse('2026-12-30T12:05:10Z');
  const t = new Date('2026-12-30T12:00:00Z');
  beforeEach(() => {
    cwMock.on(ListMetricsCommand).resolves({ Metrics: [{ Namespace: 'AWS/NetworkFlowMonitor',
      MetricName: 'DataTransferred', Dimensions: [{ Name: 'MonitorId', Value: ARN }] }] });
    cwMock.on(GetMetricDataCommand).resolves(
      { MetricDataResults: [{ Id: 'm0', Timestamps: [t], Values: [1024] }] });
    vi.useFakeTimers({ toFake: ['Date'], now });
  });
  afterEach(() => vi.useRealTimers());
  const reads = () => cwMock.commandCalls(GetMetricDataCommand).length;

  it('shares a request in flight and keeps its result for 30 s', async () => {
    await Promise.all([getNfmMetrics(), getNfmMetrics()]);
    expect(reads()).toBe(1);
    vi.setSystemTime(now + 29_000);
    await getNfmMetrics();
    expect(reads()).toBe(1);
    vi.setSystemTime(now + 31_000);
    await getNfmMetrics();
    expect(reads()).toBe(2);
  });

  it('asks again for another window, period or 5-minute grid', async () => {
    await getNfmMetrics(60);
    await getNfmMetrics(180);
    await getNfmMetrics(60, { periodSeconds: 3600 });
    await getNfmMetrics(60, { now: now + 300_000 });
    expect(reads()).toBe(4);
  });

  it('reads one metric when asked for one, and keeps what is long past for five minutes', async () => {
    const day = 86_400_000;
    await getNfmMetrics(60, { now: now - day, only: 'DataTransferred' });
    expect(cwMock.commandCalls(ListMetricsCommand).at(-1)!.args[0].input.MetricName).toBe('DataTransferred');
    vi.setSystemTime(now + 240_000);
    await getNfmMetrics(60, { now: now - day, only: 'DataTransferred' });
    expect(reads()).toBe(1);
    await getNfmMetrics(60, { now: now - day });
    expect(reads()).toBe(2);
  });

  it('does not keep a failure', async () => {
    cwMock.on(GetMetricDataCommand).rejectsOnce(new Error('throttled')).resolves({ MetricDataResults: [] });
    await expect(getNfmMetrics()).rejects.toThrow('throttled');
    await expect(getNfmMetrics()).resolves.toEqual({});
    expect(reads()).toBe(2);
  });

  it('fails on request when CloudWatch did not read a metric completely, and does not keep that', async () => {
    const page = (StatusCode: 'Complete' | 'PartialData' | 'InternalError', NextToken?: string) =>
      ({ NextToken, MetricDataResults: [{ Id: 'm0', Timestamps: [t], Values: [1], StatusCode }] });
    // A result over several pages is partial until the last one.
    cwMock.on(GetMetricDataCommand).resolvesOnce(page('PartialData', 'next')).resolvesOnce(page('Complete'));
    expect((await getNfmMetrics(60, { whole: true }))['DataTransferred:nfm-vpc-all'].values).toEqual([1, 1]);
    vi.setSystemTime(now + 31_000);
    cwMock.on(GetMetricDataCommand).resolves(page('InternalError'));
    await expect(getNfmMetrics(60, { whole: true })).rejects.toThrow('DataTransferred');
    expect((await getNfmMetrics(60))['DataTransferred:nfm-vpc-all'].values).toEqual([1]);
    await expect(getNfmMetrics(60, { whole: true })).rejects.toThrow('DataTransferred');
  });

  it('says an answer is kept from the first one until 30 s later, without asking itself', async () => {
    expect(isNfmMetricsCached(60)).toBe(false);
    expect(cwMock.calls()).toHaveLength(0);

    await getNfmMetrics(60);
    const calls = cwMock.calls().length;
    expect(isNfmMetricsCached(60)).toBe(true);
    expect(isNfmMetricsCached(180)).toBe(false); // another window is another answer
    vi.setSystemTime(now + 29_999);
    expect(isNfmMetricsCached(60)).toBe(true);
    vi.setSystemTime(now + 30_000);
    expect(isNfmMetricsCached(60)).toBe(false);
    expect(cwMock.calls()).toHaveLength(calls);
  });

  it('does not call a request in flight or a failed one kept', async () => {
    cwMock.on(GetMetricDataCommand).rejectsOnce(new Error('throttled')).resolves({ MetricDataResults: [] });
    const failing = getNfmMetrics(60);
    expect(isNfmMetricsCached(60)).toBe(false);
    await expect(failing).rejects.toThrow('throttled');
    expect(isNfmMetricsCached(60)).toBe(false);

    const pending = getNfmMetrics(60);
    expect(isNfmMetricsCached(60)).toBe(false);
    await pending;
    expect(isNfmMetricsCached(60)).toBe(true);
  });

  it('gives each caller its own copy', async () => {
    const first = await getNfmMetrics();
    first['DataTransferred:nfm-vpc-all'].values.push(1);
    expect((await getNfmMetrics())['DataTransferred:nfm-vpc-all'].values).toEqual([1024]);
  });
});

describe('listMonitorNames', () => {
  it('gives the names in one order, whatever the order of the answer: the kept flows belong to this list', async () => {
    const metric = (name: string) => ({ Namespace: 'AWS/NetworkFlowMonitor', MetricName: 'DataTransferred',
      Dimensions: [{ Name: 'MonitorId', Value: `arn:aws:networkflowmonitor:ap-northeast-2:111122223333:monitor/${name}` }] });
    cwMock.on(ListMetricsCommand).resolves({ Metrics: [metric('nfm-b'), metric('nfm-a')] });
    expect(await listMonitorNames()).toEqual(['nfm-a', 'nfm-b']);
  });
});

describe('getHealthIndicators', () => {
  const now = Date.parse('2026-12-31T04:10:20Z');
  const metric = (name: string) => ({ Namespace: 'AWS/NetworkFlowMonitor', MetricName: 'HealthIndicator', Dimensions: [{ Name: 'MonitorId', Value: ARN.replace('nfm-vpc-all', name) }] });

  it('reads the latest value of the last 15 minutes of each monitor, and only this metric', async () => {
    cwMock.on(ListMetricsCommand).resolvesOnce({ Metrics: [metric('a')], NextToken: 'x' }).resolves({ Metrics: [metric('b'), metric('c')] });
    cwMock.on(GetMetricDataCommand).resolves({ MetricDataResults: [
      { Id: 'm0', Timestamps: [new Date('2026-12-31T04:00:00Z'), new Date('2026-12-31T04:05:00Z')], Values: [0, 1] },
      { Id: 'm1', Timestamps: [new Date('2026-12-31T04:05:00Z')], Values: [0] },
      { Id: 'm2', Timestamps: [], Values: [] },
    ] });
    // A monitor without a value is not healthy, it is unknown.
    expect(await getHealthIndicators(now)).toEqual({ a: 1, b: 0 });
    expect(cwMock.commandCalls(ListMetricsCommand)[0].args[0].input).toMatchObject({ MetricName: 'HealthIndicator' });
    const { input } = cwMock.commandCalls(GetMetricDataCommand)[0].args[0];
    expect(input).toMatchObject({ StartTime: new Date('2026-12-31T03:55:20Z'), EndTime: new Date(now), ScanBy: 'TimestampAscending' });
    expect(input.MetricDataQueries?.map((q) => [q.MetricStat?.Stat, q.MetricStat?.Period])).toEqual(Array(3).fill(['Maximum', 300]));
  });

  it('asks for no values without monitors', async () => {
    cwMock.on(ListMetricsCommand).resolves({});
    expect(await getHealthIndicators(now)).toEqual({});
    expect(cwMock.commandCalls(GetMetricDataCommand)).toHaveLength(0);
  });
});
