import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import PageIntro from './PageIntro';
import ko from '@/lib/i18n/translations/ko.json';
import en from '@/lib/i18n/translations/en.json';

afterEach(cleanup);
const wrap = (ui: React.ReactNode) => render(<LanguageProvider>{ui}</LanguageProvider>);

// The 18 sidebar pages that carry an intro box (must match nav.ts + the wiring).
const PAGES = [
  'overview', 'topology', 'network', 'flows', 'paths', 'insights', 'workload',
  'monitors', 'history', 'alerts', 'anomalies', 'diagnose', 'agents', 'cost',
  'reports', 'search', 'settings', 'system',
];

describe('PageIntro', () => {
  it('says in one plain sentence what the page shows', () => {
    wrap(<PageIntro page="network" />);
    const intro = screen.getByTestId('page-intro');
    expect(intro.tagName).toBe('P');
    expect(intro.getAttribute('data-page')).toBe('network');
    expect(intro.textContent).toBe(ko['pageintro.network']);
  });

  it.each([['ko', ko], ['en', en]] as const)('has a sentence for every page in %s', (_, texts) => {
    const record = texts as Record<string, string>;
    expect(PAGES.filter((page) => !record[`pageintro.${page}`])).toEqual([]);
  });
});
