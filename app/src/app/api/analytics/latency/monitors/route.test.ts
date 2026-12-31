import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { GET } from './route';

vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn() }));
const metrics = vi.mocked(getNfmMetrics);

const get = async (query = '') => {
  const res = await GET(new Request(`http://x/api/analytics/latency/monitors${query}`));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  metrics.mockReset().mockResolvedValue({
    'RoundTripTime:a': { metric: 'RoundTripTime', monitor: 'a', timestamps: ['2026-12-30T12:00:00.000Z'], values: [450] },
    'Timeouts:b': { metric: 'Timeouts', monitor: 'b', timestamps: ['2026-12-30T12:00:00.000Z'], values: [1] },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('/api/analytics/latency/monitors', () => {
  it('answers with the RTT per monitor of the range, by the hour when it is over 3 hours', async () => {
    expect(await get('?buckets=36')).toEqual({ status: 200, body: { hourly: false, monitors: [
      { name: 'a', min: 450, p50: 450, p95: 450, points: [{ t: '2026-12-30T12:00:00.000Z', v: 450 }] }] } });
    expect((await get('?buckets=2016')).body.hourly).toBe(true);
    expect(metrics.mock.calls).toEqual([[180, { periodSeconds: 300 }], [10_080, { periodSeconds: 3600 }]]);
  });

  it('says so when CloudWatch does not answer', async () => {
    metrics.mockRejectedValue(new Error('denied'));
    expect((await get()).status).toBe(500);
  });
});
