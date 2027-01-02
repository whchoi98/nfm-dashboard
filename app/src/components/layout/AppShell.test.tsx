import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ko from '@/lib/i18n/translations/ko.json';
import AppShell from './AppShell';

let pathname = '/';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('./Sidebar', () => ({ default: () => null }));
vi.mock('./MobileTabs', () => ({ default: () => null }));
vi.mock('@/components/chat/FloatingChat', () => ({ default: () => null }));
vi.mock('@/components/charts/ztd/ZtdProvider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/lib/collection-status', () => ({
  isStale: () => false,
  useCollectionStatus: () => ({ data: null, error: null }),
}));

const scrollTo = vi.fn();
beforeEach(() => {
  scrollTo.mockClear();
  vi.stubGlobal('scrollTo', scrollTo);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const renderShell = (path: string) => {
  pathname = path;
  render(<AppShell initialLang="ko">page</AppShell>);
};
const button = () => screen.queryByRole('button', { name: ko['quickjump.title'] });
const shortcut = () => fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });

it('opens the quick jump from the top bar button and from the shortcut', () => {
  renderShell('/');
  fireEvent.click(button()!);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
  shortcut();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('has the chat in the top bar, where it covers nothing of the page', () => {
  renderShell('/');
  expect(within(screen.getByTestId('topbar')).getByRole('button', { name: ko['chat.title'] })).toBeTruthy();
  expect(within(screen.getByRole('main')).queryByRole('button')).toBeNull();
});

it.each(['/login', '/chat-popup'])('renders no quick jump on %s', (path) => {
  renderShell(path);
  expect(button()).toBeNull();
  shortcut();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('starts a new page at its top, and leaves a reload and the way back to the browser', () => {
  pathname = '/';
  const shell = () => <AppShell initialLang="ko">page</AppShell>;
  const { rerender } = render(shell());
  const go = (path: string) => { pathname = path; rerender(shell()); };
  expect(scrollTo).not.toHaveBeenCalled();
  go('/releases');
  expect(scrollTo.mock.calls).toEqual([[0, 0]]);

  // The back button: the browser knows where the reader was.
  window.history.replaceState(null, '', '/');
  fireEvent.popState(window);
  go('/');
  expect(scrollTo).toHaveBeenCalledTimes(1);
  go('/cost');
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

it('still starts the next page at its top after a step back inside one page', () => {
  pathname = '/releases';
  window.history.replaceState(null, '', '/releases');
  const { rerender } = render(<AppShell initialLang="ko">page</AppShell>);
  fireEvent.popState(window);
  pathname = '/cost';
  rerender(<AppShell initialLang="ko">page</AppShell>);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});
