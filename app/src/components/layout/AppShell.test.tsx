import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

afterEach(cleanup);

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

it('ends every page above the chat button', () => {
  renderShell('/');
  // The same variable places the button (FloatingChat), so both move together.
  expect(screen.getByRole('main').className).toContain('var(--chat-button-bottom)');
});

it.each(['/login', '/chat-popup'])('renders no quick jump on %s', (path) => {
  renderShell(path);
  expect(button()).toBeNull();
  shortcut();
  expect(screen.queryByRole('dialog')).toBeNull();
});
