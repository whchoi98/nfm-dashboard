// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyIdToken } from './auth';
import { sessionName } from './session-name';

vi.mock('./auth', async (importOriginal) => ({ ...await importOriginal<typeof import('./auth')>(), verifyIdToken: vi.fn() }));

const request = (token?: string) => ({ cookies: { get: (name: string) => (token && name === 'nfm_id_token' ? { value: token } : undefined) } });

afterEach(() => { vi.unstubAllEnvs(); vi.mocked(verifyIdToken).mockReset(); });

describe('sessionName', () => {
  it('is the part of the email before the @', async () => {
    vi.mocked(verifyIdToken).mockResolvedValue({ email: 'kim.minsu@example.com' });
    expect(await sessionName(request('t'))).toBe('kim.minsu');
    expect(verifyIdToken).toHaveBeenCalledWith('t');
  });

  it('is nobody without a session, with an invalid one and with one that names nobody', async () => {
    expect(await sessionName(request())).toBeNull();
    expect(verifyIdToken).not.toHaveBeenCalled();
    vi.mocked(verifyIdToken).mockResolvedValue(null);
    expect(await sessionName(request('t'))).toBeNull();
    vi.mocked(verifyIdToken).mockResolvedValue({ email: '' });
    expect(await sessionName(request('t'))).toBeNull();
  });

  it('is `local` when the session gate is off', async () => {
    vi.stubEnv('AUTH_DISABLED', '1');
    expect(await sessionName(request())).toBe('local');
  });
});
