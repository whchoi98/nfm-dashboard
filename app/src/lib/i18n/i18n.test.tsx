// app/src/lib/i18n/i18n.test.tsx
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { LanguageProvider, useLanguage } from './LanguageContext';
import type { Lang } from './lang';
import { translate } from './translate';
import ko from './translations/ko.json';
import en from './translations/en.json';

beforeEach(() => {
  localStorage.clear();
  document.cookie = 'nfm-lang=; Max-Age=0; Path=/';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderLanguage(initialLang?: Lang) {
  const renders: string[] = [];
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    <LanguageProvider initialLang={initialLang}>{children}</LanguageProvider>;
  const hook = renderHook(() => {
    const value = useLanguage();
    renders.push(value.t('common.refresh'));
    return value;
  }, { wrapper });
  return { ...hook, renders };
}

it('t() resolves ko/en with params and falls back to key', () => {
  const { result } = renderLanguage();
  act(() => result.current.setLang('en'));
  expect(result.current.t('nav.overview')).toBe('Operations home');
  act(() => result.current.setLang('ko'));
  expect(result.current.t('nav.overview')).toBe('운영 홈');
  expect(result.current.t('common.updatedAgo', { min: 5 })).toContain('5');
  expect(result.current.t('no.such.key')).toBe('no.such.key');
});

it('t() separates the thousands of a number and leaves a text as it is', () => {
  const { result } = renderLanguage('ko');
  expect(result.current.t('flows.count', { n: 15552 })).toContain('15,552');
  expect(result.current.t('flows.count', { n: 0 })).toContain('0');
  expect(result.current.t('report.appendix.cost.rate', { rate: 0.0125 })).toContain('$0.0125');
  expect(result.current.t('system.v.pop', { pop: '15552' })).toContain('15552');
});

it('renders initialLang on the first render', () => {
  const { renders } = renderLanguage('en');
  expect(renders[0]).toBe(en['common.refresh']);
});

it('setLang writes both the cookie and localStorage', () => {
  const { result } = renderLanguage();
  act(() => result.current.setLang('en'));
  expect(document.cookie).toContain('nfm-lang=en');
  expect(localStorage.getItem('nfm-lang')).toBe('en');
  expect(document.documentElement.lang).toBe('en');
});

it('migrates localStorage to the cookie when the cookie is missing', () => {
  localStorage.setItem('nfm-lang', 'en');
  const { result } = renderLanguage('ko');
  expect(result.current.lang).toBe('en');
  expect(document.cookie).toContain('nfm-lang=en');
  expect(document.documentElement.lang).toBe('en');
});

it('ignores localStorage when the cookie exists', () => {
  document.cookie = 'nfm-lang=ko; Path=/';
  localStorage.setItem('nfm-lang', 'en');
  const { result } = renderLanguage('en');
  expect(result.current.lang).toBe('ko');
});

it.each(['cookie', 'localStorage'])('keeps initialLang when the %s value is invalid', (source) => {
  if (source === 'cookie') document.cookie = 'nfm-lang=fr; Path=/';
  else localStorage.setItem('nfm-lang', 'fr');
  const { result } = renderLanguage('en');
  expect(result.current.lang).toBe('en');
});

it('does not persist a language the user never chose', () => {
  const { result } = renderLanguage('en');
  expect(result.current.lang).toBe('en');
  expect(document.cookie).not.toContain('nfm-lang');
  expect(document.documentElement.lang).toBe('en');
});

/** What a browser with site data blocked does on any storage access. */
function blockStorage() {
  const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
}

it('with storage blocked, falls back to initialLang and still switches', () => {
  blockStorage();
  const { result } = renderLanguage('en');
  expect(result.current.lang).toBe('en');
  act(() => result.current.setLang('ko'));
  expect(result.current.lang).toBe('ko');
  expect(document.cookie).toContain('nfm-lang=ko');
  expect(document.documentElement.lang).toBe('ko');
});

it('with storage blocked, still reads the cookie', () => {
  blockStorage();
  document.cookie = 'nfm-lang=en; Path=/';
  const { result } = renderLanguage('ko');
  expect(result.current.lang).toBe('en');
});

// formatRate writes the number and its unit in one place. A price ("$0.01/GB") is not such a rate.
it('no text adds "/GB" to a number itself', () => {
  for (const [lang, texts] of Object.entries({ ko, en })) {
    const found = Object.entries(texts).filter(([, text]) => /(?<!\$)\{\w+\}[^,.{]*\/GB/.test(text)).map(([key]) => key);
    expect(found, lang).toEqual([]);
  }
});

it('ko and en have the same keys and the same {placeholders}', () => {
  expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort());
  const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  const enDict: Record<string, string> = en;
  for (const [key, value] of Object.entries(ko)) {
    expect(placeholders(enDict[key]), key).toEqual(placeholders(value));
  }
});

it('t() takes the word for one or for more after a number, as English needs it', () => {
  expect(translate('en', 'insights.reliability.retrans', { n: 1 })).toBe('1 retransmission');
  expect(translate('en', 'insights.reliability.retrans', { n: '1' })).toBe('1 retransmission');
  expect(translate('en', 'insights.reliability.retrans', { n: 1200 })).toBe('1,200 retransmissions');
  expect(translate('en', 'insights.reliability.retrans', { n: 0 })).toBe('0 retransmissions');
  expect(translate('en', 'report.sum.timeouts.count', { n: 1 })).toBe('There was 1 timeout.');
});
