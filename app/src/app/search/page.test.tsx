import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import SearchPage from './page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('q=10.0.1.5'),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
