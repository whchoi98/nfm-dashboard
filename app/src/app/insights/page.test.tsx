import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import InsightsPage from './page';

let query = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query),
}));
vi.mock('@/lib/hooks/useAnalyticsFilters', () => ({
  useAnalyticsFilters: () => ({ filters: {}, ready: false, isDefault: true }),
}));
vi.mock('@/lib/hooks/useNamespaceOptions', () => ({ useNamespaceOptions: () => [] }));
vi.mock('@/components/analytics/FilterBar', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const view = () => (
  <LanguageProvider initialLang="ko">
    <InsightsPage />
  </LanguageProvider>
);
const selected = (key: string) =>
  screen.getByTestId(`insights-tab-${key}`).getAttribute('aria-pressed') === 'true';

it('follows ?tab= when the link changes on the open page', () => {
  query = '';
  const { rerender } = render(view());
  expect(selected('cost')).toBe(true);

  query = 'tab=dns';
  rerender(view());
  expect(selected('dns')).toBe(true);

  // A tab chosen by hand stays when the link loses its ?tab=.
  fireEvent.click(screen.getByTestId('insights-tab-latency'));
  query = '';
  rerender(view());
  expect(selected('latency')).toBe(true);
});

it('writes a clicked tab to the address bar at once, so that a filter change keeps it', () => {
  query = '';
  window.history.replaceState(null, '', '/insights?range=24h');
  render(view());
  fireEvent.click(screen.getByTestId('insights-tab-latency'));
  expect(window.location.search).toBe('?range=24h&tab=latency');
});
