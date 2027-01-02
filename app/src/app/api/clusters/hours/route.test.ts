import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { GET } from './route';

vi.mock('@/lib/cw-metrics', () => ({ getNfmMetrics: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-31T12:07:00Z') });
  vi.stubEnv('MONITORS', 'nfm-eks-one=one');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('has a week of hours per cluster from CloudWatch', async () => {
  vi.mocked(getNfmMetrics).mockResolvedValue(Object.fromEntries((['DataTransferred', 'Retransmissions'] as const).map((metric) =>
    [`${metric}:nfm-eks-one`, { metric, monitor: 'nfm-eks-one', timestamps: ['2026-12-31T11:00:00.000Z'], values: [2e9] }])));
  const body = await (await GET()).json();
  expect(vi.mocked(getNfmMetrics)).toHaveBeenCalledWith(7 * 24 * 60, { periodSeconds: 3600, now: Date.now() });
  expect(body.hours).toHaveLength(168);
  expect(body.clusters[0]).toMatchObject({ name: 'one' });
  expect(body.clusters[0].retransmissions.at(-1)).toBe(2e9);
});

it('answers 500 without detail when CloudWatch cannot be read', async () => {
  vi.mocked(getNfmMetrics).mockRejectedValue(new Error('denied'));
  const res = await GET();
  expect([res.status, await res.json()]).toEqual([500, { error: 'internal error' }]);
});
