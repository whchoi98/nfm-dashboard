import { it, expect } from 'vitest';
import { langCookie, resolveLang } from './lang';

it('a valid cookie wins over Accept-Language', () => {
  expect(resolveLang('en', 'ko-KR,ko;q=0.9')).toBe('en');
});

it('without a cookie, only an Accept-Language starting with ko gives Korean', () => {
  expect(resolveLang(undefined, 'ko-KR,ko;q=0.9')).toBe('ko');
  expect(resolveLang(undefined, 'en-US,ko;q=0.8')).toBe('en');
  expect(resolveLang(undefined, null)).toBe('en');
});

it('ignores an invalid cookie', () => {
  expect(resolveLang('fr', 'ko')).toBe('ko');
});

it('builds a one-year, site-wide cookie', () => {
  expect(langCookie('en')).toBe('nfm-lang=en; Max-Age=31536000; Path=/; SameSite=Lax');
});
