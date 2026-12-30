import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCollectionStatus } from '@/lib/ddb';
import { GET } from './route';

vi.mock('@/lib/ddb', () => ({ getCollectionStatus: vi.fn() }));

const read = vi.mocked(getCollectionStatus);
const stats = { started: 2, succeeded: 2, failed: 0, throttled: 0, rows: 10 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T12:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  read.mockReset();
});

it('returns ageSeconds computed from the server clock', async () => {
  read.mockResolvedValue({ cycleTs: '2026-12-30T11:50:00.000Z', stats });
  const res = await GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ cycleTs: '2026-12-30T11:50:00.000Z', stats, ageSeconds: 600 });
});

it('returns nulls when no cycle was recorded, 500 when the read fails', async () => {
  read.mockResolvedValue(null);
  expect(await (await GET()).json()).toEqual({ cycleTs: null, stats: null, ageSeconds: null });

  vi.spyOn(console, 'error').mockImplementation(() => {});
  read.mockRejectedValue(new Error('ddb down'));
  const res = await GET();
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: 'internal error' });
});
