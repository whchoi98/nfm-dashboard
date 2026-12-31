// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://app.example');
  vi.stubEnv('COGNITO_DOMAIN', 'https://cog.example');
  vi.stubEnv('COGNITO_CLIENT_ID', 'client123');
});
afterEach(() => vi.unstubAllEnvs());

const login = async (query = '') => {
  const res = await GET(new NextRequest(`https://app.example/api/auth/login${query}`));
  return { res, next: res.headers.getSetCookie().find((c) => c.startsWith('nfm_next='))! };
};

it('goes to Cognito and remembers in this browser where to go afterwards', async () => {
  const { res, next } = await login(`?next=${encodeURIComponent('/incidents?id=a&x=한')}`);
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toMatch(/^https:\/\/cog\.example\/oauth2\/authorize\?/);
  // Cognito does not hear of it.
  expect(res.headers.get('location')).not.toContain('incidents');
  expect(next).toBe(`nfm_next=${encodeURIComponent('/incidents?id=a&x=%ED%95%9C')}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
  expect(res.headers.getSetCookie()).toHaveLength(4);
});

it.each(['', '?next=', '?next=/', '?next=//evil.example', '?next=https://evil.example', '?next=/api/auth/logout'])(
  'forgets the target of an earlier login otherwise: %s', async (query) => {
    expect((await login(query)).next).toMatch(/^nfm_next=;.*Max-Age=0$/);
  });
