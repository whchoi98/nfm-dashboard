// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import en from '@/lib/i18n/translations/en.json';
import Sidebar from './Sidebar';

const nav = vi.hoisted(() => ({ path: '/settings' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

const scrolled: (string | null)[] = [];
Element.prototype.scrollIntoView = function (this: Element, options) {
  scrolled.push(this.textContent);
  // Anything else would move the page as well.
  expect(options).toEqual({ block: 'nearest' });
};
afterEach(() => { cleanup(); scrolled.length = 0; });

const sidebar = () => <LanguageProvider initialLang="en"><Sidebar /></LanguageProvider>;

it('shows the entry of the page, also when it is at the end of the menu', () => {
  const { rerender } = render(sidebar());
  expect(scrolled).toEqual([en['nav.settings']]);
  nav.path = '/flows';
  rerender(sidebar());
  expect(scrolled).toEqual([en['nav.settings'], en['nav.flows']]);
});

it('keeps the menu on the screen and the logout below the part that scrolls', () => {
  render(sidebar());
  expect(screen.getByTestId('sidebar').className).toContain('lg:sticky lg:top-0 lg:h-dvh');
  expect(screen.getByRole('link', { name: en['auth.logout'] }).closest('nav')).toBeNull();
});
