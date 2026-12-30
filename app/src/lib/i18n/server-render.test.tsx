// The server knows the language (cookie) but not the time zone of the browser, so
// a date may only appear after the first render in the browser.
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_ITEMS } from '@/components/layout/nav';
import { ThemeProvider } from '@/lib/theme/ThemeContext';
import { clockTime, formatDateTime, formatUsd } from '@/lib/format';
import { LanguageProvider, useLanguage } from './LanguageContext';
import type { Lang } from './lang';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = new Date(2026, 11, 30, 15, 45).toISOString();
function Shown() {
  const { t, lang } = useLanguage();
  return <p>{`${formatDateTime(AT, lang)} / ${clockTime(AT)} / ${formatUsd(0.004, t)}`}</p>;
}
const SHOWN: Record<Lang, string> = {
  ko: '2026. 12. 30. 15:45 / 15:45 / 0.01달러 미만',
  en: 'Dec 30, 2026, 15:45 / 15:45 / less than $0.01',
};

let root: Root | null = null;
beforeEach(() => {
  localStorage.clear();
  document.cookie = 'nfm-lang=; Max-Age=0; Path=/';
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** What the server sent, what the browser made of it, and what React complained about. */
async function load(ui: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  host.innerHTML = renderToString(ui);
  const served = host.textContent;
  const complaints: unknown[] = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => { complaints.push(args[0]); });
  await act(async () => { root = hydrateRoot(host, ui, { onRecoverableError: (e) => complaints.push(e) }); });
  return { served, shown: host.textContent, complaints };
}

describe('dates and numbers', () => {
  it.each<[Lang, string]>([['ko', 'en-US'], ['en', 'ko-KR']])(
    'are in the saved language %s when the browser speaks %s, from the first render on', async (lang, browser) => {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
      document.cookie = `nfm-lang=${lang}; Path=/`;
      const { served, shown, complaints } = await load(<LanguageProvider initialLang={lang}><Shown /></LanguageProvider>);
      expect(served).toBe(SHOWN[lang]);
      expect(shown).toBe(SHOWN[lang]);
      expect(complaints).toEqual([]);
    });

  it('change without a warning when only the local storage knows the language', async () => {
    localStorage.setItem('nfm-lang', 'en');
    const { served, shown, complaints } = await load(<LanguageProvider initialLang="ko"><Shown /></LanguageProvider>);
    expect(served).toBe(SHOWN.ko);
    expect(shown).toBe(SHOWN.en);
    expect(complaints).toEqual([]);
  });
});

const PAGES = import.meta.glob<{ default: React.ComponentType }>(['../../app/**/page.tsx', '!../../app/topology/**']);

describe('no page sends a time from the server', () => {
  it.each(NAV_ITEMS.map((item) => item.href).filter((href) => href !== '/topology'))('%s', async (href) => {
    const { default: Page } = await PAGES[`../../app${href === '/' ? '' : href}/page.tsx`]();
    const html = renderToString(
      <LanguageProvider initialLang="ko"><ThemeProvider><Page /></ThemeProvider></LanguageProvider>,
    );
    const words = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
    expect(words.length).toBeGreaterThan(0);
    expect(words).not.toMatch(/\b\d{1,2}:\d{2}\b|\b\d{4}\. ?\d{1,2}\. ?\d{1,2}|\b\d{4}-\d{2}-\d{2}/);
  }, 30_000);
});
