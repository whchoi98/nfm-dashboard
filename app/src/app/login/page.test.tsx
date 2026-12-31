// Before the login there is nothing to open yet, so the page shows no menu, top bar or chat,
// already in the HTML of the server: anything that goes away later would flash.
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AppShell from '@/components/layout/AppShell';
import en from '@/lib/i18n/translations/en.json';
import ko from '@/lib/i18n/translations/ko.json';
import LoginPage from './page';

let pathname = '/login';
let search = '';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));

const SHELL = 'nav, [data-testid="topbar"], [data-testid="sidebar"], [data-testid="floating-chat-fab"]';
const app = <AppShell initialLang="ko"><LoginPage /></AppShell>;
/** The page as the server sends it, or after its first render in the browser. */
const shown = (where: 'server' | 'browser') => {
  if (where === 'browser') return render(app).container;
  const host = document.createElement('div');
  host.innerHTML = renderToString(app);
  return host;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.cookie = 'nfm-lang=; max-age=0; path=/';
  document.documentElement.classList.remove('dark');
  pathname = '/login';
  search = '';
});

describe.each(['server', 'browser'] as const)('/login from the %s', (where) => {
  it('is a name, one sentence, the login link and the choice of language and theme', () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const page = shown(where);
    expect(page.querySelectorAll(SHELL)).toHaveLength(0);
    expect(page.querySelectorAll('main')).toHaveLength(1);
    expect(page.querySelector('h1')!.textContent).toBe('NFM Dashboard');
    expect([...page.querySelectorAll('p')].map((p) => p.textContent)).toEqual([ko['auth.intro']]);
    expect([...page.querySelectorAll('a')].map((e) => [e.textContent, e.getAttribute('href')]))
      .toEqual([[ko['auth.login'], '/api/auth/login']]);
    expect([...page.querySelectorAll('button')].map((e) => e.getAttribute('aria-label')))
      .toEqual([ko['common.switchLang'], ko['common.toggleTheme']]);
    // Every API needs a session.
    expect(fetched).not.toHaveBeenCalled();
  });

  it('has the menu on every other path', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    pathname = '/flows';
    expect(shown(where).querySelectorAll('nav').length).toBeGreaterThan(0);
  });
});

it('hands over where to go after the login, but no other site', () => {
  search = `next=${encodeURIComponent('/incidents?id=a&b=1')}`;
  render(app);
  expect(screen.getByRole('link').getAttribute('href')).toBe(`/api/auth/login?next=${encodeURIComponent('/incidents?id=a&b=1')}`);
  cleanup();
  search = 'next=//evil.example';
  render(app);
  expect(screen.getByRole('link').getAttribute('href')).toBe('/api/auth/login');
});

it('changes the language and the theme before the login', () => {
  render(app);
  const dark = document.documentElement.classList.contains('dark');
  fireEvent.click(screen.getByRole('button', { name: ko['common.switchLang'] }));
  expect(screen.getByRole('link').textContent).toBe(en['auth.login']);
  fireEvent.click(screen.getByRole('button', { name: en['common.toggleTheme'] }));
  expect(document.documentElement.classList.contains('dark')).toBe(!dark);
});

it('says that a login failed, with an icon', () => {
  search = 'error=1';
  render(app);
  const failure = screen.getByRole('alert');
  expect(failure.textContent).toBe(ko['auth.loginError']);
  expect(failure.querySelector('svg')).not.toBeNull();
});
