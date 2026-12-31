// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, ConflictError, getIncident, NotFoundError } from '@/lib/incidents/store';
import type { IncidentDetail } from '@/lib/incidents/types';
import { GET, PATCH } from './route';

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/auth')>(),
  verifyIdToken: vi.fn(async (token: string) => (token === 'valid' ? { email: 'kim.minsu@example.com' } : null)),
}));
vi.mock('@/lib/incidents/store', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/incidents/store')>(), act: vi.fn(), getIncident: vi.fn(),
}));

const APP = 'https://app.example';
const ID = '20261231-0405-7k2m';
const NOW = '2026-12-31T04:10:20.123Z';
const DETAIL = { incident: { id: ID }, owner: 'kim.minsu', events: [], known: [] } as unknown as IncidentDetail;
const context = (id = ID) => ({ params: Promise.resolve({ id }) });
const later = (days: number, more = 0) => new Date(Date.parse(NOW) + days * 86_400_000 + more).toISOString();

const patch = async (body: unknown, { origin = APP, type = 'application/json', token = 'valid', id = ID }: { origin?: string | null; type?: string; token?: string; id?: string } = {}) => {
  const headers = new Headers({ 'content-type': type, cookie: `nfm_id_token=${token}` });
  if (origin) headers.set('origin', origin);
  const res = await PATCH(new NextRequest(`http://10.0.0.1:3000/api/incidents/${id}`, {
    method: 'PATCH', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), context(id));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ['Date'] });
  vi.stubEnv('APP_URL', APP);
  vi.stubEnv('AUTH_DISABLED', '');
  vi.mocked(act).mockReset().mockResolvedValue();
  vi.mocked(getIncident).mockReset().mockResolvedValue(DETAIL);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('GET /api/incidents/<id>', () => {
  it('is the incident with its events, or 404', async () => {
    const res = await GET(new Request(`${APP}/api/incidents/${ID}`), context());
    expect(await res.json()).toEqual(DETAIL);
    expect(getIncident).toHaveBeenCalledWith(ID);
    vi.mocked(getIncident).mockResolvedValue(null);
    expect((await GET(new Request(APP), context())).status).toBe(404);
  });

  it.each(['STATE', 'x', `${ID}#1`, `x${ID}`, '../judge'])('asks the table for nothing but an incident: %s', async (id) => {
    expect((await GET(new Request(APP), context(id))).status).toBe(404);
    expect(getIncident).not.toHaveBeenCalled();
  });

  it('says that it failed, not why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getIncident).mockRejectedValue(new Error('table arn'));
    const res = await GET(new Request(APP), context());
    expect([res.status, await res.json()]).toEqual([500, { error: 'internal error' }]);
  });
});

describe('PATCH /api/incidents/<id>', () => {
  it.each([
    [{ action: 'take' }], [{ action: 'release' }], [{ action: 'unknown' }], [{ action: 'known', until: later(30) }],
  ])('does %j in the name of the session and answers with the incident as it is now', async (action) => {
    expect(await patch({ ...action, by: 'somebody else' })).toEqual({ status: 200, body: DETAIL });
    // Nothing of the body but what the action has.
    expect(act).toHaveBeenCalledWith(ID, action, 'kim.minsu', NOW);
  });

  it('takes the end of a mark from a clock that is a little ahead, and hands on one form of time', async () => {
    expect((await patch({ action: 'known', until: later(30, 60_000) })).status).toBe(200);
    await patch({ action: 'known', until: '2027-01-05T09:00:00+09:00' });
    expect(act).toHaveBeenLastCalledWith(ID, { action: 'known', until: '2027-01-05T00:00:00.000Z' }, 'kim.minsu', NOW);
  });

  it('trims a note', async () => {
    await patch({ action: 'note', text: '  노드를 교체했습니다.\n확인 중  ' });
    expect(act).toHaveBeenCalledWith(ID, { action: 'note', text: '노드를 교체했습니다.\n확인 중' }, 'kim.minsu', NOW);
    expect((await patch({ action: 'note', text: 'a'.repeat(1000) })).status).toBe(200);
  });

  it.each([
    [{ action: 'delete' }, 'action'], [{}, 'action'], [null, 'action'], ['{', 'body'], [[], 'action'],
    [{ action: 'note' }, 'note'], [{ action: 'note', text: ' \n ' }, 'note'], [{ action: 'note', text: 'a'.repeat(1001) }, 'note'], [{ action: 'note', text: 5 }, 'note'],
    [{ action: 'known' }, 'until'], [{ action: 'known', until: 'soon' }, 'until'], [{ action: 'known', until: later(0, -1) }, 'until'], [{ action: 'known', until: later(31) }, 'until'],
    [{ action: 'known', until: 2027 }, 'until'],
  ])('refuses %j', async (body, error) => {
    expect(await patch(body)).toEqual({ status: 400, body: { error } });
    expect(act).not.toHaveBeenCalled();
  });

  it('takes JSON only, which a form of another site cannot send', async () => {
    for (const type of ['text/plain', 'text/plain; application/json', 'application/json5']) expect((await patch({ action: 'take' }, { type })).status).toBe(415);
    expect((await patch({ action: 'take' }, { type: 'application/json; charset=utf-8' })).status).toBe(200);
  });

  it.each([null, 'https://evil.example', 'http://app.example', 'https://app.example.evil.example', 'null'])('refuses the origin %s', async (origin) => {
    expect((await patch({ action: 'take' }, { origin })).status).toBe(403);
    expect(act).not.toHaveBeenCalled();
  });

  it('compares with its own address when no other is known', async () => {
    vi.stubEnv('APP_URL', '');
    expect((await patch({ action: 'take' }, { origin: APP })).status).toBe(403);
    expect((await patch({ action: 'take' }, { origin: 'http://10.0.0.1:3000' })).status).toBe(200);
  });

  it('needs a session', async () => {
    expect((await patch({ action: 'take' }, { token: 'old' })).status).toBe(401);
    vi.stubEnv('AUTH_DISABLED', '1');
    expect((await patch({ action: 'take' }, { token: 'old' })).status).toBe(200);
    expect(act).toHaveBeenCalledWith(ID, { action: 'take' }, 'local', NOW);
  });

  it('says what went wrong while writing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(act).mockRejectedValueOnce(new NotFoundError(ID)).mockRejectedValueOnce(new ConflictError()).mockRejectedValueOnce(new Error('arn'));
    expect(await patch({ action: 'take' })).toEqual({ status: 404, body: { error: 'not found' } });
    expect(await patch({ action: 'take' })).toEqual({ status: 409, body: { error: 'conflict' } });
    expect(await patch({ action: 'take' })).toEqual({ status: 500, body: { error: 'internal error' } });
    expect((await patch({ action: 'take' }, { id: 'STATE' })).status).toBe(404);
  });
});
