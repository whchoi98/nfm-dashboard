import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import { moversLens, type MoversResult } from '@/lib/analytics/movers';
import ZtdProvider from '@/components/charts/ztd/ZtdProvider';
import MoversTab from './MoversTab';

let pollData: MoversResult;
vi.mock('@/lib/use-polling', () => ({
  usePolling: (url: string) => ({ data: pollData, error: null, loading: false }),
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
  expect(screen.getAllByText('비교할 데이터가 부족합니다')).toHaveLength(4);
  expect(screen.queryByText(ko['insights.movers.empty'])).toBeNull();
  expect(screen.queryByText(ko['insights.movers.silentEmpty'])).toBeNull();
});

it('MoversTab shows the change chart and keeps toplist-movers-traffic sortable', () => {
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

describe('marks', () => {
  const flow = (metric: 'DATA_TRANSFERRED' | 'RETRANSMISSIONS', value: number, serviceName: string) => ({
    edgeHash: `${serviceName}-${metric}`, monitor: 'm', metric, category: 'INTRA_AZ' as const, bucket: 'b', value,
    unit: 'x', a: { podNamespace: 'shop', serviceName }, b: { podNamespace: 'shop', serviceName }, traversedConstructs: [],
  });
  const words = (testId: string) =>
    [ko['toplist.status.danger'], ko['toplist.status.warn']].filter((w) => screen.getByTestId(testId).textContent?.includes(w));
  const show = (current: ReturnType<typeof flow>[], prior: ReturnType<typeof flow>[]) => {
    pollData = moversLens(current, prior);
    render(<LanguageProvider><ZtdProvider><MoversTab filters={DEFAULT_FILTERS} /></ZtdProvider></LanguageProvider>);
  };

  it('a rise is marked from 5 events on', () => {
    show([flow('RETRANSMISSIONS', 4, 'cart')], [flow('RETRANSMISSIONS', 1, 'cart')]);
    expect(words('widget-movers-retrans')).toEqual([]);
    cleanup();
    show([flow('RETRANSMISSIONS', 5, 'cart')], [flow('RETRANSMISSIONS', 1, 'cart')]);
    expect(words('widget-movers-retrans')).toEqual([ko['toplist.status.warn']]);
  });

  it('writes a rise of more than ten times as a factor, not as a percentage', () => {
    show([flow('DATA_TRANSFERRED', 515e6, 'cart'), flow('DATA_TRANSFERRED', 3e6, 'pay')], [flow('DATA_TRANSFERRED', 1e6, 'cart'), flow('DATA_TRANSFERRED', 1e6, 'pay')]);
    const list = screen.getByTestId('toplist-movers-traffic').textContent;
    expect(list).toContain('직전의 515배');
    expect(list).toContain('200.0% 증가');
  });

  it('traffic that stopped is a warning, retransmissions that stopped are none', () => {
    show([], [flow('RETRANSMISSIONS', 90, 'cart')]);
    expect(words('widget-movers-silent')).toEqual([]);
    cleanup();
    show([], [flow('DATA_TRANSFERRED', 90e6, 'cart')]);
    expect(words('widget-movers-silent')).toEqual([ko['toplist.status.warn']]);
  });
});
