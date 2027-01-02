import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import en from '@/lib/i18n/translations/en.json';
import MobileTabs from './MobileTabs';
import Sidebar from './Sidebar';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

afterEach(cleanup);

// jsdom has no layout, so this pins the classes that keep a long label on one line at 390 px.
it('keeps a tab label on one line and gives it the width it needs', () => {
  render(<LanguageProvider initialLang="en"><MobileTabs /></LanguageProvider>);
  const tab = screen.getByRole('link', { name: en['nav.overview'] });
  expect(tab.className).toContain('whitespace-nowrap');
  expect(tab.className).toContain('flex-auto');
});

it.each([['menu', Sidebar], ['mobile menu', MobileTabs]])('logs out from the %s, and leaves nothing of the visit in the browser', (_, Menu) => {
  render(<LanguageProvider initialLang="en"><Menu /></LanguageProvider>);
  const more = screen.queryByRole('button', { name: en['nav.more'] });
  if (more) fireEvent.click(more);
  const link = screen.getByRole('link', { name: en['auth.logout'] });
  expect(link.getAttribute('href')).toBe('/api/auth/logout');
  sessionStorage.setItem('nfm-chat', '[]');
  link.addEventListener('click', (e) => e.preventDefault()); // jsdom cannot leave the page
  fireEvent.click(link);
  expect(sessionStorage.length).toBe(0);
});

it('scrolls the rest of the menu on a screen that is too low for it', () => {
  render(<LanguageProvider initialLang="en"><MobileTabs /></LanguageProvider>);
  fireEvent.click(screen.getByRole('button', { name: en['nav.more'] }));
  expect(screen.getByRole('link', { name: en['nav.settings'] }).parentElement!.className).toContain('overflow-y-auto');
});

// A phone has no room for it in the top bar.
it('switches the language from the rest of the menu', () => {
  document.cookie = 'nfm-lang=en; path=/';
  render(<LanguageProvider initialLang="en"><MobileTabs /></LanguageProvider>);
  fireEvent.click(screen.getByRole('button', { name: en['nav.more'] }));
  fireEvent.click(screen.getByRole('button', { name: /한국어/ }));
  expect(screen.getByRole('button', { name: '더보기' })).toBeTruthy();
  document.cookie = 'nfm-lang=; max-age=0; path=/';
});
