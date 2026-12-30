import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import SearchPage from './page';

let params = 'q=10.0.1.5';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(params),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  params = 'q=10.0.1.5';
});

it('/search?q=10.0.1.5 fills the box and searches', async () => {
  const fetchMock = vi.fn(async (_url: string) =>
    Response.json({ results: [{ type: 'ip', label: '10.0.1.5', href: '/flows' }] }));
  vi.stubGlobal('fetch', fetchMock);
  render(<LanguageProvider><SearchPage /></LanguageProvider>);
  expect(screen.getByDisplayValue('10.0.1.5')).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('link', { name: '10.0.1.5' })).toBeTruthy());
  expect(fetchMock.mock.calls.map(([u]) => u)).toEqual(['/api/search?q=10.0.1.5']);
});

it('follows a later ?q= and otherwise leaves the typed text alone', async () => {
  const fetchMock = vi.fn(async (_url: string) => Response.json({ results: [] }));
  vi.stubGlobal('fetch', fetchMock);
  const page = () => <LanguageProvider><SearchPage /></LanguageProvider>;
  const { rerender } = render(page());
  const box = screen.getByDisplayValue('10.0.1.5') as HTMLInputElement;

  fireEvent.change(box, { target: { value: 'typed' } });
  rerender(page());
  expect(box.value).toBe('typed');

  params = 'q=shop';
  rerender(page());
  expect(box.value).toBe('shop');
  await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith('/api/search?q=shop', expect.anything()));

  // A link without ?q= keeps what is there.
  params = '';
  rerender(page());
  expect(box.value).toBe('shop');
});
