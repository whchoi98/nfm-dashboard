import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadReport } from '@/lib/report/load';
import { GET } from './route';

vi.mock('@/lib/report/load', () => ({ loadReport: vi.fn(async () => ({ made: true })) }));
const load = vi.mocked(loadReport);
const ask = async (query: string) => {
  const res = await GET(new Request(`http://localhost/api/reports/period${query}`));
  return [res.status, await res.json()];
};

beforeEach(() => {
  load.mockClear();
  vi.stubEnv('MONITORS', 'nfm-eks-GPU01=GPU01,nfm-eks-blue=blue');
  vi.useFakeTimers({ now: Date.parse('2026-12-31T03:00:00Z'), toFake: ['Date'] });
});

describe('GET /api/reports/period', () => {
  it('gives the last closed week without a query', async () => {
    expect(await ask('')).toEqual([200, { made: true }]);
    expect(load.mock.calls[0]).toEqual([expect.objectContaining({ type: 'week', from: '2026-12-21' }), null, null]);
  });

  it('passes the period and the namespace of the link', async () => {
    await ask('?type=month&from=2026-11-01&ns=kube-system');
    expect(load.mock.calls[0]).toEqual([expect.objectContaining({ type: 'month', from: '2026-11-01', to: '2026-11-30' }), 'kube-system', null]);
    await ask('?type=week&from=&to=&ns=&cluster=');
    expect(load.mock.calls[1]).toEqual([expect.objectContaining({ from: '2026-12-21' }), null, null]);
    await ask('?cluster=GPU01&ns=shop');
    expect(load.mock.calls[2]).toEqual([expect.objectContaining({ from: '2026-12-21' }), 'shop', 'GPU01']);
    await ask('?cluster=all');
    expect(load.mock.calls[3][2]).toBeNull();
  });

  it.each([
    ['?type=year', 'format'], ['?type=week&from=2026-12-22', 'start'], ['?type=week&from=2026-12-28', 'open'],
    ['?type=custom&from=2026-10-01&to=2026-12-01', 'length'], ['?type=month&from=2026-05-01', 'archive'],
    [`?ns=${encodeURIComponent("x' OR '1'='1")}`, 'namespace'], ['?ns=Upper', 'namespace'],
    ['?cluster=gone', 'cluster'], [`?cluster=${encodeURIComponent("x' OR '1'='1")}`, 'cluster'],
  ])('refuses %s with the code %s', async (query, error) => {
    expect(await ask(query)).toEqual([400, { error }]);
    expect(load).not.toHaveBeenCalled();
  });

  it('hides what went wrong inside', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    load.mockRejectedValueOnce(new Error('secret detail'));
    expect(await ask('')).toEqual([500, { error: 'internal error' }]);
  });
});
