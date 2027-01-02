// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CHAT_FORGET_EVENT } from '@/lib/chat-launcher';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { MENU_COOKIE } from '@/lib/menu-state';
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

it('the logout ends a running answer before it clears what the browser keeps', () => {
  const seen: (string | null)[] = [];
  const onForget = () => seen.push(sessionStorage.getItem('nfm-chat'));
  window.addEventListener(CHAT_FORGET_EVENT, onForget);
  sessionStorage.setItem('nfm-chat', '[]');
  render(sidebar());
  const link = screen.getByRole('link', { name: en['auth.logout'] });
  link.addEventListener('click', (e) => e.preventDefault()); // jsdom has no navigation
  fireEvent.click(link);
  window.removeEventListener(CHAT_FORGET_EVENT, onForget);
  expect(seen).toEqual(['[]']);
  expect(sessionStorage.length).toBe(0);
});

it('folds to icons that still say where they lead, and remembers it for the next page', () => {
  document.cookie = `${MENU_COOKIE}=; max-age=0; path=/`;
  const { unmount } = render(sidebar());
  // By their targets; the first one is the logo.
  const links = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'));
  const open = links();
  const fold = screen.getByRole('button', { name: en['nav.fold'] });
  expect(fold.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(fold);
  expect(screen.queryByText(en['nav.cost'])).toBeNull();
  expect(links()).toEqual(open);
  // Without a text the name comes with the pointer.
  expect(screen.getByRole('link', { name: en['nav.cost'] }).title).toBe(en['nav.cost']);
  expect(document.cookie).toContain(`${MENU_COOKIE}=icons`);
  unmount();

  // The server knows the choice from the cookie, so nothing moves after the page has loaded.
  render(<LanguageProvider initialLang="en"><Sidebar initialFolded /></LanguageProvider>);
  fireEvent.click(screen.getByRole('button', { name: en['nav.unfold'] }));
  expect(screen.getByText(en['nav.cost'])).toBeTruthy();
  expect(document.cookie).toContain(`${MENU_COOKIE}=open`);
});
