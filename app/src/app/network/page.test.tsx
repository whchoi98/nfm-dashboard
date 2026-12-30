// /network reads and writes the shared filters; the real usePolling runs, so the
// fetched urls show what the page actually asks for on load.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import NetworkPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const fetchMock = vi.fn((url: string) =>
  Promise.resolve(
    Response.json(
      url === '/api/topology'
        ? { nodes: [{ namespace: 'shop' }] }
        : { pairs: [], totalBytes: 0, totalRetrans: 0, retransRateOverall: 0 },
    ),
  ),
);
const networkUrls = () =>
  fetchMock.mock.calls.map(([url]) => url).filter((u) => u.startsWith('/api/network'));
const radio = (name: string, value: string) =>
  document.querySelector<HTMLInputElement>(`input[name="facet-${name}"][value="${value}"]`)!;

beforeEach(() => {
  window.sessionStorage.setItem(
    'nfm-analytics-filters',
    JSON.stringify({ range: '24h', namespace: 'shop' }),
  );
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

it('?ns= overwrites the shared namespace, loads once, and stays changeable', async () => {
  window.history.replaceState(null, '', '/network?ns=gone');
  render(<LanguageProvider><NetworkPage /></LanguageProvider>);
  await waitFor(() => expect(radio('namespace', 'shop')).toBeTruthy());
  expect(networkUrls()).toEqual([
    '/api/network?buckets=288&namespace=gone&src=service&dst=service&metric=volume',
  ]);
  // Not in the snapshot, still listed and selected.
  expect(radio('namespace', 'gone').checked).toBe(true);

  await act(async () => fireEvent.click(radio('namespace', 'shop')));
  expect(radio('namespace', 'shop').checked).toBe(true);
  expect(networkUrls().at(-1)).toContain('namespace=shop');
  expect(new URLSearchParams(window.location.search).get('ns')).toBeNull();
});

it('?category=all shows all categories although one is stored', async () => {
  window.sessionStorage.setItem(
    'nfm-analytics-filters', JSON.stringify({ range: '1h', category: 'INTER_AZ' }));
  window.history.replaceState(null, '', '/network?namespace=shop&category=all&range=1h');
  render(<LanguageProvider><NetworkPage /></LanguageProvider>);
  await waitFor(() => expect(networkUrls()).toEqual([
    '/api/network?buckets=12&namespace=shop&src=service&dst=service&metric=volume',
  ]));
  expect(radio('category', 'all').checked).toBe(true);
});
