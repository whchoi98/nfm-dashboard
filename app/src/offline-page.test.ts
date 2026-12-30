// public/offline.html: it is shown without a network, so it must stand alone and cannot use t().
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LANG_COOKIE } from '@/lib/i18n/lang';

const html = readFileSync(join(__dirname, '..', 'public', 'offline.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];

/** jsdom does not run the script of a written document, so it runs here, as the browser would. */
function open({ browser = 'en-US', cookie, theme, osDark = false }: {
  browser?: string; cookie?: string; theme?: string; osDark?: boolean;
} = {}) {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
  vi.stubGlobal('matchMedia', () => ({ matches: osDark }));
  if (cookie) document.cookie = `${LANG_COOKIE}=${cookie}`;
  if (theme) localStorage.setItem('nfm-theme', theme);
  document.documentElement.className = '';
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>/, '').replace('</html>', '');
  document.documentElement.lang = html.match(/<html lang="(\w+)"/)![1];
  new Function(script)();
}
const heading = () => [...document.querySelectorAll('h1')]
  .filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.textContent);
const barColor = () => document.querySelector('meta[name="theme-color"]')!.getAttribute('content');

beforeEach(() => {
  localStorage.clear();
  document.cookie = `${LANG_COOKIE}=; Max-Age=0`;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('needs no other file', () => {
  expect(html).not.toMatch(/\b(?:src|href|action|srcset)\s*=|url\(|@import|fetch\(|https?:/i);
});

it.each([
  ['the browser', { browser: 'ko-KR' }, 'ko'],
  ['the browser', { browser: 'en-US' }, 'en'],
  ['the browser, when neither fits', { browser: 'de-DE' }, 'en'],
  ['the app over the browser', { browser: 'en-US', cookie: 'ko' }, 'ko'],
  ['the app over the browser', { browser: 'ko-KR', cookie: 'en' }, 'en'],
])('takes the language from %s (%o)', (_, given, lang) => {
  open(given);
  expect(document.documentElement.lang).toBe(lang);
  expect(heading()).toEqual([lang === 'ko' ? '대시보드에 연결할 수 없습니다' : 'Cannot connect to the dashboard']);
});

it.each([
  [{ osDark: true }, true], [{ osDark: false }, false],
  [{ osDark: true, theme: 'light' }, false], [{ osDark: false, theme: 'dark' }, true],
])('takes the theme from the app, then from the OS (%o)', (given, dark) => {
  open(given);
  expect(document.documentElement.classList.contains('dark')).toBe(dark);
  expect(barColor()).toBe(dark ? '#1C1C1C' : '#FFFFFF');
});

it('opens when the browser blocks the storage', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('SecurityError'); }, clear: () => {} });
  open({ browser: 'ko-KR', osDark: true });
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(heading()).toHaveLength(1);
});

it('has the same parts in both languages and one button each that reloads', () => {
  open();
  const parts = (lang: string) => [...document.body.querySelectorAll(`[lang="${lang}"]`)].map((el) => el.tagName);
  expect(parts('ko')).toEqual(parts('en'));
  for (const lang of ['ko', 'en']) {
    const button = document.querySelector(`button[lang="${lang}"]`)!;
    expect(button.getAttribute('onclick')).toBe('location.reload()');
  }
});

it('follows the text style of the app', () => {
  open();
  expect(document.body.textContent).not.toMatch(/[·•–—→←↔]|\p{Extended_Pictographic}/u);
});

it('names nothing of the environment: it opens without a login', () => {
  expect(html).not.toMatch(/amazon|aws|cognito|cloudfront|eks|arn:|\b\d{12}\b|\b\d+\.\d+\.\d+/i);
});
