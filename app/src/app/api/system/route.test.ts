// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCollectionHistory, getCollectionStatus } from '@/lib/ddb';
import { judgeStatus } from '@/lib/incidents/store';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({ getCollectionStatus: vi.fn(), getCollectionHistory: vi.fn() }));
vi.mock('@/lib/incidents/store', () => ({ judgeStatus: vi.fn() }));
const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { send = send; },
  GetMetricDataCommand: class { constructor(public input: unknown) {} },
}));

const status = vi.mocked(getCollectionStatus);
const history = vi.mocked(getCollectionHistory);
const judging = vi.mocked(judgeStatus);
const judge = { cycleTs: '2026-12-30T11:50:00.000Z', sending: true, waitingSince: null, lastMessageAt: null };
const stats = { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 332 };
const rows = [{ cycleTs: '2026-12-30T11:45:00.000Z', stats }, { cycleTs: '2026-12-30T11:50:00.000Z', stats }];
// What AWS could put next to the numbers. Made up, and none of it may reach the body.
const ARN = 'arn:aws:lambda:ap-northeast-2:000000000000:function:example';

const answer = async ({ input }: { input: { MetricDataQueries: { Id: string }[] } }) => ({
  Messages: [{ Value: ARN }],
  MetricDataResults: input.MetricDataQueries.map((q) => ({ Id: q.Id, Label: ARN, StatusCode: 'Complete', Values: [5] })),
});

// The metrics are kept for a minute, so each test starts an hour after the previous one.
let now = Date.parse('2026-12-30T12:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  status.mockResolvedValue({ cycleTs: '2026-12-30T11:50:00.000Z', stats });
  history.mockResolvedValue(rows);
  judging.mockResolvedValue(judge);
  send.mockImplementation(answer);
});
afterEach(() => {
  now += 3_600_000;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('returns collection, history and archive values', async () => {
  const res = await GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    checkedAt: '2026-12-30T12:00:00.000Z',
    collect: { cycleTs: '2026-12-30T11:50:00.000Z', ageSeconds: 600, stats },
    history: rows,
    archive: { errors: 5, iteratorAgeMs: 5, incomingRecords: 5, freshnessSeconds: 5 },
    judge,
  });
  expect(history).toHaveBeenCalledWith(24);
});

it('returns nulls when no cycle was recorded', async () => {
  status.mockResolvedValue(null);
  history.mockResolvedValue([]);
  const body = await (await GET()).json();
  expect(body.collect).toEqual({ cycleTs: null, ageSeconds: null, stats: null });
  expect(body.history).toEqual([]);
});

it.each([[60, 0], [61, null]])('a record dated %d s in the future has the age %s', async (ahead, ageSeconds) => {
  const cycleTs = new Date(now + ahead * 1000).toISOString();
  status.mockResolvedValue({ cycleTs, stats });
  const { collect } = await (await GET()).json();
  expect(collect).toEqual({ cycleTs, ageSeconds, stats });
});

it('CloudWatch failure: 200 with null archive values', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  send.mockRejectedValue(new Error(`not allowed for ${ARN}`));
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.archive).toEqual({ errors: null, iteratorAgeMs: null, incomingRecords: null, freshnessSeconds: null });
  expect(body.collect.ageSeconds).toEqual(expect.any(Number));
});

it('the state of the judge is null when its table cannot be read, and the rest is answered', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  judging.mockRejectedValue(new Error(`no such table ${ARN}`));
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.judge).toBeNull();
  expect(body.collect.ageSeconds).toEqual(expect.any(Number));
  expect(log).toHaveBeenCalledTimes(1);
});

it('DynamoDB failure: 500 without the error text', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const read of [status, history]) {
    read.mockRejectedValueOnce(new Error(`AccessDenied ${ARN}`));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal error' });
  }
});

it('the body contains no 12-digit number and no "arn:"', async () => {
  const body = await (await GET()).text();
  expect(body).not.toMatch(/\d{12}/);
  expect(body).not.toContain('arn:');
});
