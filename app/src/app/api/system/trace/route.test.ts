// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics, isNfmMetricsCached } from '@/lib/cw-metrics';
import { getCollectionStatus, getFlowsWindow, isFlowsWindowCached } from '@/lib/ddb';
import { GET } from './route';

// Only these exist, so a route that reads anything else fails.
vi.mock('@/lib/ddb', () => ({
  getCollectionStatus: vi.fn(), getFlowsWindow: vi.fn(), isFlowsWindowCached: vi.fn(),
}));
vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn(), isNfmMetricsCached: vi.fn() }));

const status = vi.mocked(getCollectionStatus);
const flows = vi.mocked(getFlowsWindow);
const metrics = vi.mocked(getNfmMetrics);
const isCached = vi.mocked(isFlowsWindowCached);
const isKept = vi.mocked(isNfmMetricsCached);
// What AWS could put into an error. Made up, and none of it may reach the body.
const ARN = 'arn:aws:dynamodb:ap-northeast-2:000000000000:table/example';

const after = <T,>(ms: number, value: T) => new Promise<T>((resolve) => { setTimeout(() => resolve(value), ms); });
const failAfter = (ms: number) => new Promise<never>((_resolve, reject) => {
  setTimeout(() => reject(new Error(`AccessDenied ${ARN}`)), ms);
});
const answer = async () => {
  const res = GET();
  await vi.runAllTimersAsync();
  return res;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  isCached.mockImplementation(() => after(5, false));
  isKept.mockReturnValue(false);
  status.mockImplementation(() => after(20, null));
  flows.mockImplementation(() => after(300, []));
  metrics.mockImplementation(() => after(100, {}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('runs exactly getCollectionStatus, getFlowsWindow(12) and getNfmMetrics(60)', async () => {
  const res = GET();
  await vi.advanceTimersByTimeAsync(5);
  // All three have started while none has answered.
  expect(status.mock.calls).toEqual([[]]);
  expect(flows.mock.calls).toEqual([[12]]);
  expect(metrics.mock.calls).toEqual([[60]]);
  await vi.runAllTimersAsync();
  expect((await res).status).toBe(200);
});

it('answers with the time of each read; that of the flows contains the check whether they are current', async () => {
  expect(await (await answer()).json()).toEqual({
    serverMs: 305,
    record: { ok: true, ms: 20 },
    flows: { ok: true, ms: 305, cached: false },
    cloudwatch: { ok: true, ms: 100, cached: false },
  });
});

it('a slow collection record has its own time when the flows are cached', async () => {
  isCached.mockImplementation(async () => true);
  flows.mockImplementation(async () => []);
  isKept.mockReturnValue(true);
  metrics.mockImplementation(async () => ({}));
  status.mockImplementation(() => after(4000, null));
  expect(await (await answer()).json()).toEqual({
    serverMs: 4000,
    record: { ok: true, ms: 4000 },
    flows: { ok: true, ms: 0, cached: true },
    cloudwatch: { ok: true, ms: 0, cached: true },
  });
});

it('the check for a new collection, a DynamoDB read as well, does not hold up the record', async () => {
  // Both read the same table, so one after the other a slow DynamoDB would count twice.
  isCached.mockImplementation(() => after(4000, true));
  flows.mockImplementation(async () => []);
  status.mockImplementation(() => after(4000, null));
  expect(await (await answer()).json()).toMatchObject(
    { serverMs: 4000, record: { ms: 4000 }, flows: { ms: 4000, cached: true } });
});

it('checks the cache before it reads the flows', async () => {
  isCached.mockImplementation(() => after(5, true));
  const res = GET();
  await vi.advanceTimersByTimeAsync(4);
  expect(isCached.mock.calls).toEqual([[12]]);
  expect(flows).not.toHaveBeenCalled();
  await vi.runAllTimersAsync();
  expect((await (await res).json()).flows.cached).toBe(true);
});

it('checks for a kept CloudWatch answer before it reads', async () => {
  isKept.mockReturnValue(true);
  const body = await (await answer()).json();
  expect(isKept.mock.calls).toEqual([[60]]);
  expect(isKept.mock.invocationCallOrder[0]).toBeLessThan(metrics.mock.invocationCallOrder[0]);
  expect(body.cloudwatch).toEqual({ ok: true, ms: 100, cached: true });
});

it('one failing read: 200, ok false for it, the others keep their times', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  status.mockImplementation(() => failAfter(20));
  let res = await answer();
  expect(res.status).toBe(200);
  let text = await res.text();
  expect(JSON.parse(text)).toMatchObject({ record: { ok: false, ms: 20 }, flows: { ok: true, ms: 305 } });
  expect(JSON.parse(text).cloudwatch).toEqual({ ok: true, ms: 100, cached: false });
  expect(text).not.toContain('arn:');

  status.mockImplementation(() => after(20, null));
  metrics.mockImplementation(() => failAfter(40));
  res = await answer();
  expect(res.status).toBe(200);
  text = await res.text();
  expect(JSON.parse(text)).toMatchObject({ record: { ok: true, ms: 20 }, flows: { ok: true, ms: 305 } });
  expect(JSON.parse(text).cloudwatch).toEqual({ ok: false, ms: 40, cached: false });
  expect(text).not.toContain('arn:');
  expect(log).toHaveBeenCalledTimes(2);
});

it('is not cached: Cache-Control no-store', async () => {
  expect((await answer()).headers.get('cache-control')).toBe('no-store');
  await answer();
  expect(flows).toHaveBeenCalledTimes(2);
});
