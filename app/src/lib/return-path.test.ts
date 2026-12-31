import { describe, expect, it } from 'vitest';
import { returnPath, withNext } from './return-path';

const APP = 'https://app.example';

describe('returnPath', () => {
  it.each([
    '/incidents?id=20261231-0405-7k2m', '/', '/network?ns=shop&buckets=12', '/monitors/nfm-eks-one', '/history?from=2026-12-01#rows', '/logins', '/apiary',
    '/search?q=%2F%2Fevil.example', '/%5Cevil.example', `/${'a'.repeat(511)}`,
  ])('keeps a path of the dashboard: %s', (path) => {
    expect(returnPath(path)).toBe(path);
    expect(new URL(returnPath(path), APP).origin).toBe(APP);
  });

  it.each([
    null, '', 'incidents', '//evil.example', '///evil.example', '/\\evil.example', '\\\\evil.example', 'https://evil.example', 'javascript:alert(1)',
    '/.//evil.example', '/x/..//evil.example', '/%2e//evil.example', '/\t/evil.example', '/\n/evil.example', '/a\u0000b', `/${'a'.repeat(512)}`,
    '/api/auth/logout', '/x/../api/auth/logout', '/%61pi/auth/logout', '/api', '/login', '/login?next=/login', '/login/', '/%zz',
  ])('is the home for anything else: %j', (value) => {
    expect(returnPath(value)).toBe('/');
  });
});

describe('withNext', () => {
  it('adds the target as one value of the address, and nothing for the home', () => {
    expect(withNext('/login', '/network?ns=a&buckets=12')).toBe('/login?next=%2Fnetwork%3Fns%3Da%26buckets%3D12');
    expect(withNext('/login?error=1', '/alerts')).toBe('/login?error=1&next=%2Falerts');
    expect(withNext('/login', '/')).toBe('/login');
  });
});
