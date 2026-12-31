// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { judgeStatus, listIncidents } from '@/lib/incidents/store';
import type { IncidentRow } from '@/lib/incidents/types';
import { GET } from './route';

vi.mock('@/lib/incidents/store', () => ({ listIncidents: vi.fn(), judgeStatus: vi.fn() }));

const NOW = '2026-12-31T04:10:20.123Z';
const row = (id: string, state: string, namespace: string | null = 'shop') =>
  ({ id, state, targets: [{ key: `service:${id}`, namespace: null }, { key: 'x', namespace }] }) as unknown as IncidentRow;
const JUDGE = { cycleTs: NOW, sending: false, waitingSince: null, lastMessageAt: null };
const get = async (query = '') => {
  const res = await GET(new Request(`https://app.example/api/incidents${query}`));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ['Date'] });
  vi.mocked(listIncidents).mockReset().mockResolvedValue([row('a', 'active'), row('b', 'stopped', 'batch'), row('c', 'ended')]);
  vi.mocked(judgeStatus).mockReset().mockResolvedValue(JUDGE);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('GET /api/incidents', () => {
  it('is the last seven days, and what the judge does', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.items.map((i: IncidentRow) => i.id)).toEqual(['a', 'b', 'c']);
    expect(body.judge).toEqual(JUDGE);
    expect(listIncidents).toHaveBeenCalledWith({ from: '2026-12-24T04:10:20.123Z', to: NOW });
  });

  it('takes a period, a state and a namespace', async () => {
    expect((await get('?from=2026-12-01T00:00:00%2B09:00&to=2026-12-05T00:00:00Z&state=ended')).body.items).toMatchObject([{ id: 'c' }]);
    expect(listIncidents).toHaveBeenCalledWith({ from: '2026-11-30T15:00:00.000Z', to: '2026-12-05T00:00:00.000Z' });
    expect((await get('?namespace=batch')).body.items).toMatchObject([{ id: 'b' }]);
    expect((await get('?namespace=batch&state=ended')).body.items).toEqual([]);
  });

  it('reads only what has not ended for "open"', async () => {
    expect((await get('?state=open')).body.items).toHaveLength(3);
    expect(listIncidents).toHaveBeenCalledWith({ open: true });
  });

  it('goes back as far as the table does', async () => {
    expect((await get('?from=2025-01-01&to=2026-02-05')).status).toBe(200);
    expect((await get('?from=2025-01-01&to=2026-02-06')).body).toEqual({ error: 'period' });
  });

  it.each([
    ['?state=gone', 'state'], ['?from=yesterday', 'period'], ['?to=x', 'period'], ['?from=2026-12-05&to=2026-12-01', 'period'], ['?from=2025-01-01', 'period'],
  ])('refuses %s', async (query, error) => {
    expect(await get(query)).toEqual({ status: 400, body: { error } });
    expect(listIncidents).not.toHaveBeenCalled();
  });

  it('says that it failed, not why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(listIncidents).mockRejectedValue(new Error('table arn'));
    expect(await get()).toEqual({ status: 500, body: { error: 'internal error' } });
  });
});
