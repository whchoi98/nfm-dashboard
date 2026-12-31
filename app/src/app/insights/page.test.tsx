import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clickAnalyze } from '@/components/chat/test-click';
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
let hidden: string[] = [];
vi.mock('@/components/analytics/FilterBar', () => ({ default: ({ hide }: { hide: string[] }) => { hidden = hide; return null; } }));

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

it('asks the chat about the open tab', () => {
  query = '';
  render(view());
  const kinds = ['cost', 'reliability', 'latency', 'dependencies', 'dns', 'efficiency', 'scorecard', 'movers'].map((tab) => {
    fireEvent.click(screen.getByTestId(`insights-tab-${tab}`));
    return clickAnalyze()?.hint?.kind;
  });
  expect(kinds).toEqual(['cost', 'reliability', 'latency', 'traffic', 'dns', 'cost', 'scorecard', 'changes']);
});

it('has the cluster among its filters', () => {
  render(view());
  expect(hidden).toEqual(['metric']);
});
