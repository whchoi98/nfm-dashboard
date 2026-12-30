import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import en from '@/lib/i18n/translations/en.json';
import ko from '@/lib/i18n/translations/ko.json';
import type { SearchResult } from '@/lib/search';
import { NAV_ITEMS } from './nav';
import QuickJump from './QuickJump';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const pod = (name: string): SearchResult => ({
  type: 'pod',
  label: name,
  sublabel: 'shop',
  href: `/flows?ns=shop&pod=${name}`,
});
const answer = (...results: SearchResult[]) => Response.json({ results });
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  push.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => answer());
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <input aria-label="page input" />
      <QuickJump open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} />
    </>
  );
}

const renderJump = (lang: 'ko' | 'en' = 'ko') =>
  render(
    <LanguageProvider initialLang={lang}>
      <Harness />
    </LanguageProvider>,
  );

const pageInput = () => screen.getByLabelText('page input');
const openJump = () => fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
const box = () => screen.getByRole('combobox') as HTMLInputElement;
const options = () => screen.queryAllByRole('option').map((o) => o.textContent ?? '');
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(box(), { key: k, ...init });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it('opens with Ctrl+K and Cmd+K, also while an input has focus', () => {
  renderJump();
  expect(screen.queryByRole('dialog')).toBeNull();
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    pageInput().focus();
    // fireEvent returns false when preventDefault was called (no browser search box).
    expect(fireEvent.keyDown(pageInput(), { key: 'k', ...modifier })).toBe(false);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.activeElement).toBe(box());
    expect(key('k', modifier)).toBe(false);
    key('Escape');
  }
});

it('opens with Ctrl+K while a Korean input source reports a Hangul key', () => {
  renderJump();
  fireEvent.keyDown(document.body, { key: 'ㅏ', code: 'KeyK', ctrlKey: true });
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('lists the 18 menus before typing and filters them by the current-language label', () => {
  renderJump('ko');
  openJump();
  expect(NAV_ITEMS).toHaveLength(18);
  expect(options()).toHaveLength(18);
  type(ko['nav.topology']);
  expect(options()).toHaveLength(1);
  expect(options()[0]).toContain(ko['nav.topology']);
  cleanup();

  renderJump('en');
  openJump();
  type(en['nav.topology'].toUpperCase());
  expect(options()).toHaveLength(1);
  expect(options()[0]).toContain(en['nav.topology']);
});

it('the menu and the quick jump contain 시스템 구조 directly below the home', () => {
  expect(NAV_ITEMS.slice(0, 2).map((i) => i.href)).toEqual(['/', '/system']);
  renderJump('ko');
  openJump();
  expect(options()[1]).toContain('시스템 구조');
  type('시스템');
  key('Enter');
  expect(push).toHaveBeenCalledWith('/system');
});

it('searches after 300 ms from 2 characters; 1 character sends no request', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => answer(pod('cart-7d9')));
  renderJump();
  openJump();
  type('c');
  await wait(1000);
  expect(fetchMock).not.toHaveBeenCalled();

  type('c&');
  await wait(299);
  expect(fetchMock).not.toHaveBeenCalled();
  await wait(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe('/api/search?q=c%26');
  expect(options().some((o) => o.includes('cart-7d9'))).toBe(true);
});

it('ArrowDown + Enter navigates and closes', () => {
  renderJump();
  openJump();
  key('ArrowDown');
  expect(box().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1].id);
  expect(screen.getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true');
  key('Enter');
  expect(push).toHaveBeenCalledWith(NAV_ITEMS[1].href);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('choosing a search result by click navigates to its link', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => answer(pod('cart-7d9')));
  renderJump();
  openJump();
  type('cart');
  await wait(300);
  fireEvent.click(screen.getByRole('option', { name: /cart-7d9/ }));
  expect(push).toHaveBeenCalledWith('/flows?ns=shop&pod=cart-7d9');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Enter during IME composition does nothing', () => {
  renderJump();
  openJump();
  key('Enter', { isComposing: true });
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('Escape closes only the quick jump and restores focus', () => {
  const { container } = renderJump();
  pageInput().focus();
  openJump();
  // The container stands for `document` in the app, where Next.js mounts React:
  // a listener on React's own root node is not stopped by a synthetic event.
  const spies = [document, window, container].map((target) => {
    const spy = vi.fn();
    target.addEventListener('keydown', spy);
    return { target, spy };
  });
  key('Escape');
  for (const { target, spy } of spies) {
    expect(spy).not.toHaveBeenCalled();
    target.removeEventListener('keydown', spy);
  }
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(pageInput());
});

it('keeps Tab inside the dialog and closes from the close button and the backdrop', () => {
  renderJump();
  openJump();
  const close = screen.getByRole('button', { name: ko['common.close'] });
  expect(key('Tab')).toBe(false);
  expect(document.activeElement).toBe(close);
  expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(false);
  expect(document.activeElement).toBe(box());
  fireEvent.click(close);
  expect(screen.queryByRole('dialog')).toBeNull();
  openJump();
  fireEvent.click(screen.getByTestId('quick-jump-backdrop'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a failed search keeps the menu results and shows an error line', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => Response.json({ error: 'internal error' }, { status: 500 }));
  renderJump('en');
  openJump();
  type('cost');
  await wait(300);
  expect(screen.getByText(en['quickjump.searchFailed'])).toBeTruthy();
  expect(options().some((o) => o.includes(en['nav.cost']))).toBe(true);
});

it('a slow response for an older query never replaces the newer one', async () => {
  vi.useFakeTimers();
  let releaseOld!: (r: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => (releaseOld = resolve)));
  fetchMock.mockImplementation(async () => answer(pod('new-pod')));
  renderJump();
  openJump();
  type('old');
  await wait(300);
  type('new');
  await wait(300);
  await act(async () => releaseOld(answer(pod('old-pod'))));
  expect(options().some((o) => o.includes('new-pod'))).toBe(true);
  expect(options().some((o) => o.includes('old-pod'))).toBe(false);
});

it('takes Ctrl+K from the browser also while a syllable is being composed', () => {
  renderJump();
  openJump();
  expect(key('ㅏ', { code: 'KeyK', ctrlKey: true, isComposing: true })).toBe(false);
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('sends focus that lands on the dialog itself back to the input', () => {
  renderJump();
  openJump();
  // A click on an empty area or on the status line focuses the dialog element.
  act(() => screen.getByRole('dialog').focus());
  expect(document.activeElement).toBe(box());
});

it('reports the list as expanded only while it has options', () => {
  renderJump();
  openJump();
  expect(box().getAttribute('aria-expanded')).toBe('true');
  type('zzzz');
  expect(box().getAttribute('aria-expanded')).toBe('false');
});

it('a failed search with no matching menu does not claim to show menus', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(async () => Response.json({ error: 'internal error' }, { status: 500 }));
  renderJump('en');
  openJump();
  type('zzzz');
  await wait(300);
  expect(screen.getByRole('status').textContent).toBe(en['quickjump.searchFailedNoMatch']);
  expect(screen.queryByText(en['quickjump.searchFailed'])).toBeNull();
});
