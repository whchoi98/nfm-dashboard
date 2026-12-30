import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import en from '@/lib/i18n/translations/en.json';
import MobileTabs from './MobileTabs';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

afterEach(cleanup);

// jsdom has no layout, so this pins the classes that keep a long label on one line at 390 px.
it('keeps a tab label on one line and gives it the width it needs', () => {
  render(<LanguageProvider initialLang="en"><MobileTabs /></LanguageProvider>);
  const tab = screen.getByRole('link', { name: en['nav.overview'] });
  expect(tab.className).toContain('whitespace-nowrap');
  expect(tab.className).toContain('flex-auto');
});
