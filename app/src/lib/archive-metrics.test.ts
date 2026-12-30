// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getArchiveMetrics } from './archive-metrics';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { send = send; },
  GetMetricDataCommand: class { constructor(public input: unknown) {} },
}));

type Query = { Id: string; MetricStat: { Stat: string; Period: number; Metric: {
  Namespace: string; MetricName: string; Dimensions: { Name: string; Value: string }[] } } };
type Input = { StartTime: Date; EndTime: Date; MetricDataQueries: Query[] };

const answer = (values: Record<string, number[]>) => async ({ input }: { input: Input }) => ({
  MetricDataResults: input.MetricDataQueries.map((q) => ({
    Id: q.Id, StatusCode: 'Complete', Values: values[q.MetricStat.Metric.MetricName] ?? [],
  })),
});

const full = {
  Errors: [1, 0, 2], IteratorAge: [2000, 24000, 3000],
  IncomingRecords: [100, 200], 'DeliveryToS3.DataFreshness': [301, 335],
};
const nulls = { errors: null, iteratorAgeMs: null, incomingRecords: null, freshnessSeconds: null };

// The module keeps an answer between tests, so each test starts an hour after the previous one.
let now = Date.parse('2026-12-30T12:00:00.000Z');
beforeEach(() => {
  now += 3_600_000;
  send.mockReset();
});
afterEach(() => vi.restoreAllMocks());

it('reads the four metrics of the last 15 minutes, sums counts and takes the largest age', async () => {
  send.mockImplementation(answer(full));
  expect(await getArchiveMetrics(now)).toEqual(
    { errors: 3, iteratorAgeMs: 24000, incomingRecords: 300, freshnessSeconds: 335 });

  const { input } = send.mock.calls[0][0] as { input: Input };
  expect(input.EndTime.getTime()).toBe(now);
  expect(input.StartTime.getTime()).toBe(now - 900_000);
  const lambda = { Namespace: 'AWS/Lambda',
    Dimensions: [{ Name: 'FunctionName', Value: 'nfm-dashboard-archive-transform' }] };
  const firehose = { Namespace: 'AWS/Firehose',
    Dimensions: [{ Name: 'DeliveryStreamName', Value: 'nfm-dashboard-flow-archive' }] };
  expect(input.MetricDataQueries.map((q) => ({ ...q.MetricStat.Metric, stat: q.MetricStat.Stat }))).toEqual([
    { ...lambda, MetricName: 'Errors', stat: 'Sum' },
    { ...lambda, MetricName: 'IteratorAge', stat: 'Maximum' },
    { ...firehose, MetricName: 'IncomingRecords', stat: 'Sum' },
    { ...firehose, MetricName: 'DeliveryToS3.DataFreshness', stat: 'Maximum' },
  ]);
});

it('gives null, not 0, for a metric without data points', async () => {
  send.mockImplementation(answer({ Errors: [0] }));
  expect(await getArchiveMetrics(now)).toEqual({ ...nulls, errors: 0 });
});

it('asks CloudWatch once within 60 s and again after it', async () => {
  send.mockImplementation(answer(full));
  const [a, b] = await Promise.all([getArchiveMetrics(now), getArchiveMetrics(now)]);
  expect(await getArchiveMetrics(now + 59_999)).toEqual(a);
  expect(b).toEqual(a);
  expect(send).toHaveBeenCalledTimes(1);

  await getArchiveMetrics(now + 60_000);
  expect(send).toHaveBeenCalledTimes(2);
});

it('does not keep a failed read', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  send.mockRejectedValueOnce(new Error('throttled'));
  expect(await getArchiveMetrics(now)).toEqual(nulls);

  send.mockImplementation(answer(full));
  expect((await getArchiveMetrics(now + 1000)).errors).toBe(3);
  expect(send).toHaveBeenCalledTimes(2);
});

// A part of the data points gives a sum that is too small, so PartialData is no value either.
it.each([['InternalError', []], ['Forbidden', []], ['PartialData', [1]]])(
  'does not keep an answer in which a metric could not be read completely (%s)', async (StatusCode, Values) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  send.mockImplementationOnce(async (cmd: { input: Input }) => {
    const res = await answer(full)(cmd);
    res.MetricDataResults[0] = { ...res.MetricDataResults[0], StatusCode, Values };
    return res;
  });
  expect(await getArchiveMetrics(now)).toEqual(
    { errors: null, iteratorAgeMs: 24000, incomingRecords: 300, freshnessSeconds: 335 });

  send.mockImplementation(answer(full));
  expect((await getArchiveMetrics(now + 1000)).errors).toBe(3);
});

it('gives up on a CloudWatch call after 5 s', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
  send.mockImplementation((_cmd: unknown, options?: { abortSignal?: AbortSignal }) =>
    new Promise((_resolve, reject) => {
      options?.abortSignal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));

  const values = getArchiveMetrics(now);
  controller.abort();
  expect(await values).toEqual(nulls);
  expect(timeout).toHaveBeenCalledWith(5000);
});
