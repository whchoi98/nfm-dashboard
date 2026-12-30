import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { CloudWatchClient, ListMetricsCommand, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { getNfmMetrics, hourlyToFiveMinuteMean, type NfmSeries } from './cw-metrics';

const cwMock = mockClient(CloudWatchClient);

beforeEach(() => { cwMock.reset(); });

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
