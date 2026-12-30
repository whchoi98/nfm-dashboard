import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import FlowsPage from './page';

let query = '';
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({ replace }),
}));
const urls: string[] = [];
vi.mock('@/lib/use-polling', () => ({
  usePolling: (url: string) => {
    urls.push(url);
    return { data: null, dataUrl: null, error: null, loading: true };
  },
}));

beforeEach(() => {
  query = '';
  urls.length = 0;
  replace.mockReset();
});
afterEach(cleanup);

const view = () => (
  <LanguageProvider initialLang="ko">
    <FlowsPage />
  </LanguageProvider>
);
const flowsUrl = () => urls.filter((u) => u.startsWith('/api/flows')).at(-1);

it('applies ?ns=&pod= from the link, also when the link changes on the open page', () => {
  query = 'ns=shop&pod=cart-1';
  const { rerender } = render(view());
  expect(flowsUrl()).toBe('/api/flows?limit=200&ns=shop&pod=cart-1');

  query = 'ns=pay&pod=api-2';
  rerender(view());
  expect(flowsUrl()).toBe('/api/flows?limit=200&ns=pay&pod=api-2');
  expect((screen.getByLabelText(ko['flows.pod']) as HTMLInputElement).value).toBe('api-2');
});

it('drops the link query when the filter is cleared, so the same link applies again', () => {
  query = 'ns=shop&pod=cart-1';
  const { rerender } = render(view());
  fireEvent.click(screen.getByRole('button', { name: ko['filter.clear'] }));
  expect(replace).toHaveBeenCalledWith('/flows', { scroll: false });
  query = '';
  rerender(view());
  expect(flowsUrl()).not.toContain('pod=');

  query = 'ns=shop&pod=cart-1';
  rerender(view());
  expect(flowsUrl()).toBe('/api/flows?limit=200&ns=shop&pod=cart-1');
});

it('keeps a filter applied by hand when the link query is dropped', () => {
  query = 'ns=shop&pod=cart-1';
  const { rerender } = render(view());
  fireEvent.change(screen.getByLabelText(ko['flows.pod']), { target: { value: 'cart-9' } });
  fireEvent.click(screen.getByRole('button', { name: ko['filter.apply'] }));
  expect(replace).toHaveBeenCalledWith('/flows', { scroll: false });
  query = '';
  rerender(view());
  expect(flowsUrl()).toBe('/api/flows?limit=200&ns=shop&pod=cart-9');
});
