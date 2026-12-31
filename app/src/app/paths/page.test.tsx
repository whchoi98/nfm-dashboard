import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import PathsPage from './page';

const EDGE = '0123456789abcdef0123456789abcdef';
let query = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({ replace: vi.fn() }),
}));
type Reply = { data: unknown; error: string | null; loading: boolean };
let answer: (url: string) => Reply;
vi.mock('@/lib/use-polling', () => ({ usePolling: (url: string) => answer(url) }));

const show = () => render(<LanguageProvider><PathsPage /></LanguageProvider>);

beforeEach(() => {
  query = '';
  sessionStorage.clear();
});
afterEach(cleanup);

it('says that the connections could not be read instead of loading for ever', () => {
  answer = () => ({ data: null, error: 'boom', loading: false });
  show();
  const top = within(screen.getByTestId('paths-top'));
  expect(top.getByText(ko['common.error'])).toBeTruthy();
  expect(top.queryByText(ko['common.loading'])).toBeNull();
});

it('keeps the connections on screen when a later read fails', () => {
  answer = (url) => (url === '/api/topology'
    ? { data: { nodes: [], edges: [] }, error: 'boom', loading: false }
    : { data: null, error: null, loading: true });
  show();
  expect(screen.getByTestId('top-edges-panel')).toBeTruthy();
});

it('names the chosen connection in plain text, with its whole ID on hover', () => {
  query = `edge=${EDGE}`;
  answer = () => ({ data: null, error: null, loading: true });
  show();
  const chosen = screen.getByTitle(EDGE);
  expect(chosen.textContent).toContain(EDGE.slice(0, 12));
  expect(chosen.className).not.toMatch(/\bbg-/);
});
