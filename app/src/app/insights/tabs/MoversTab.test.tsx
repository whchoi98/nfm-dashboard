import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import { moversLens, type MoversResult } from '@/lib/analytics/movers';
import ZtdProvider from '@/components/charts/ztd/ZtdProvider';
import MoversTab from './MoversTab';

let pollData: MoversResult;
vi.mock('@/lib/use-polling', () => ({
  usePolling: (url: string) => ({ data: pollData, dataUrl: url, error: null, loading: false }),
}));

afterEach(cleanup);

it('shows the insufficientPrior message instead of insights.movers.empty', () => {
  pollData = { ...moversLens([], []), insufficientPrior: true };
  render(
    <LanguageProvider>
      <MoversTab filters={DEFAULT_FILTERS} />
    </LanguageProvider>,
  );
  // All four widgets, the went-silent one included: nothing was compared.
  expect(screen.getAllByText('비교할 이전 기간의 데이터가 부족합니다')).toHaveLength(4);
  expect(screen.queryByText(ko['insights.movers.empty'])).toBeNull();
  expect(screen.queryByText(ko['insights.movers.silentEmpty'])).toBeNull();
});

it('MoversTab shows the dumbbell and keeps toplist-movers-traffic sortable', () => {
  const flow = {
    edgeHash: 'h', monitor: 'm', metric: 'DATA_TRANSFERRED' as const, category: 'INTRA_AZ' as const,
    bucket: 'b', value: 100, unit: 'Bytes', a: { podNamespace: 'shop', serviceName: 'cart' }, b: {},
    traversedConstructs: [],
  };
  pollData = moversLens([flow], []);
  render(
    <LanguageProvider>
      <ZtdProvider>
        <MoversTab filters={DEFAULT_FILTERS} />
      </ZtdProvider>
    </LanguageProvider>,
  );
  const widget = screen.getByTestId('widget-movers-traffic');
  const drawn = [...widget.querySelectorAll('svg text')].map((n) => n.textContent);
  expect(drawn).toContain('shop/cart');
  const list = within(widget).getByTestId('toplist-movers-traffic');
  expect(within(list).getAllByRole('button').length).toBeGreaterThan(0);
  // Nothing to draw for a metric without movers.
  expect(screen.getByTestId('widget-movers-retrans').querySelector('svg.ztd-svg, svg text')).toBeNull();
});
