import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { NAV_ITEMS } from './layout/nav';
import PageIntro, { PAGE_KEYS } from './PageIntro';
import ko from '@/lib/i18n/translations/ko.json';
import en from '@/lib/i18n/translations/en.json';

afterEach(cleanup);
const wrap = (ui: React.ReactNode) => render(<LanguageProvider>{ui}</LanguageProvider>);

describe('PageIntro', () => {
  it('says in one plain sentence what the page shows', () => {
    wrap(<PageIntro page="network" />);
    const intro = screen.getByTestId('page-intro');
    expect(intro.tagName).toBe('P');
    expect(intro.getAttribute('data-page')).toBe('network');
    expect(intro.textContent).toBe(ko['pageintro.network']);
  });

  it('knows every page of the menu, and the releases, which open from the version', () => {
    expect([...PAGE_KEYS].sort()).toEqual([...NAV_ITEMS.map((item) => item.key.replace('nav.', '')), 'releases'].sort());
  });

  it.each([['ko', ko], ['en', en]] as const)('has a sentence for every page in %s', (_, texts) => {
    const record = texts as Record<string, string>;
    expect(PAGE_KEYS.filter((page) => !record[`pageintro.${page}`])).toEqual([]);
  });
});
