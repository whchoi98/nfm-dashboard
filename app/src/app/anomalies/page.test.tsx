// Selection wiring: activating a row opens the shared AnomalyDetailPanel
// (Task 1) with the deep-link href built from the anomaly's label, and
// Escape (handled inside the panel) closes it again. The selection is held
// by composite id and the shown anomaly is re-derived from the LIVE polled
// array each render, so the panel follows polls and auto-closes when the
// anomaly resolves out of the list.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import AnomaliesPage from './page';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Anomaly } from '@/lib/analytics/anomalies';
import type { ErrorRates } from '@/lib/analytics/reliability';
import ko from '@/lib/i18n/translations/ko.json';

// No vitest globals in this repo, so testing-library's auto-cleanup does not
// run between tests — clean up explicitly (matches FacetRail/AnomalyDetailPanel tests).
afterEach(cleanup);
beforeEach(() => {
  pollData = { anomalies };
  pollError = null;
  polled.length = 0;
  window.sessionStorage.clear();
});

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const anomalies: Anomaly[] = [
  { key: 'ecommerce/cart-svc', label: 'ecommerce/cart-svc', kind: 'retrans',
    metric: 'RETRANSMISSIONS', value: 12.3, baseline: 10, severity: 'critical' },
];

// usePolling is the page's only data source — stub it to read a mutable
// module-scope value so a test can vary what the "poll" returns between the
// initial render and a rerender (simulating the 30s refresh).
let pollData: { anomalies: Anomaly[]; rates?: ErrorRates; insufficientPrior?: true } | null = { anomalies };
let pollError: string | null = null;
/** Every url the page asked to poll; null (not ready yet) is left out. */
const polled: string[] = [];
vi.mock('@/lib/use-polling', () => ({
  usePolling: (url: string | null) => {
    if (url?.startsWith('/api/anomalies')) polled.push(url);
    return { data: pollData, error: pollError, loading: false };
  },
}));
// Settings hook provides thresholds/σ read into the query string.
vi.mock('@/lib/settings', () => ({
  useSettings: () => ({ settings: { defaultRange: '1h', retransThreshold: 10, timeoutThreshold: 5, anomalySigma: 3 } }),
}));

const renderPage = () =>
  render(<LanguageProvider><AnomaliesPage /></LanguageProvider>);

describe('AnomaliesPage selection', () => {
  it('opens the detail panel when a row is activated, and closes on Escape', async () => {
    pollData = { anomalies };
    renderPage();
    expect(screen.queryByTestId('anomaly-detail')).toBeNull();
    fireEvent.click(screen.getByTestId('anomaly-row-ecommerce/cart-svc'));
    expect(await screen.findByTestId('anomaly-detail')).toBeTruthy();
    expect(screen.getByTestId('anomaly-link-topology').getAttribute('href')).toBe(
      '/topology?focus=ecommerce%2Fcart-svc');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('anomaly-detail')).toBeNull());
  });

  it('auto-closes the panel when the selected anomaly resolves out of the live list', async () => {
    pollData = { anomalies };
    const { rerender } = renderPage();
    fireEvent.click(screen.getByTestId('anomaly-row-ecommerce/cart-svc'));
    expect(await screen.findByTestId('anomaly-detail')).toBeTruthy();

    // Next poll no longer contains the anomaly (it resolved). The shown
    // anomaly is re-derived from the live array, so the panel disappears.
    pollData = { anomalies: [] };
    rerender(<LanguageProvider><AnomaliesPage /></LanguageProvider>);
    await waitFor(() => expect(screen.queryByTestId('anomaly-detail')).toBeNull());
  });
});

// Literal, so a missing translation key cannot make the assertions vacuous.
const INSUFFICIENT = '비교할 데이터가 부족합니다';

describe('AnomaliesPage shared filters', () => {
  it('shows the insufficientPrior message instead of the empty message', () => {
    pollData = { anomalies: [], insufficientPrior: true };
    renderPage();
    expect(screen.getByText(INSUFFICIENT)).toBeTruthy();
    expect(screen.queryByText(ko['anomalies.empty'])).toBeNull();
    // Nothing was compared, so the tiles must not report a healthy zero.
    expect(screen.getByTestId('anomalies-count-retrans').textContent).toContain('—');
  });

  it('shows the message once above the rows that were checked, and no healthy zero', () => {
    pollData = { anomalies, insufficientPrior: true };
    renderPage();
    expect(screen.getAllByText(INSUFFICIENT)).toHaveLength(1);
    expect(screen.getByTestId('anomaly-row-ecommerce/cart-svc')).toBeTruthy();
    expect(screen.getByTestId('anomalies-count-retrans').textContent).toContain('1');
    expect(screen.getByTestId('anomalies-count-spike').textContent).toContain('—');
    expect(screen.getByTestId('anomalies-count-timeout').textContent).toContain('—');
  });

  it('requests namespace and category from the shared filters', () => {
    window.sessionStorage.setItem(
      'nfm-analytics-filters',
      JSON.stringify({ range: '24h', namespace: 'shop', category: 'INTER_AZ' }),
    );
    renderPage();
    // One url only: the page never polls with the defaults first.
    expect([...new Set(polled)]).toEqual([
      '/api/anomalies?buckets=288&namespace=shop&category=INTER_AZ&retrans=10&timeout=5&sigma=3',
    ]);
    expect(screen.getByTestId('filter-bar')).toBeTruthy();
  });
});

it('asks for the chosen cluster', () => {
  window.sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ cluster: 'blue' }));
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><AnomaliesPage /></ClusterProvider></LanguageProvider>);
  expect(new Set(polled)).toEqual(new Set(['/api/anomalies?buckets=12&cluster=blue&retrans=10&timeout=5&sigma=3']));
  expect(screen.getByLabelText<HTMLSelectElement>('클러스터').value).toBe('blue');
});

describe('AnomaliesPage count tiles', () => {
  const tile = (kind: string) => screen.getByTestId(`anomalies-count-${kind}`).textContent!;

  it('reports no healthy zero when the url has no answer', () => {
    pollData = null;
    pollError = 'boom';
    renderPage();
    expect(tile('retrans')).toContain('—');
    expect(tile('retrans')).not.toContain(ko['status.healthy']);
  });

  it('takes each tile status from the most severe anomaly of its kind', () => {
    pollData = {
      anomalies: [
        { ...anomalies[0], severity: 'warn' },
        { ...anomalies[0], key: 'a', label: 'a', kind: 'timeout', metric: 'TIMEOUTS', severity: 'warn' },
        { ...anomalies[0], key: 'b', label: 'b', kind: 'timeout', metric: 'TIMEOUTS', severity: 'critical' },
      ],
    };
    renderPage();
    expect(tile('retrans')).toContain(ko['anomalies.severity.warn']);
    expect(tile('retrans')).not.toContain(ko['anomalies.severity.critical']);
    expect(tile('timeout')).toContain(ko['anomalies.severity.critical']);
    expect(tile('spike')).toContain(ko['status.healthy']);
  });
});

describe('AnomaliesPage rows', () => {
  const row = (key: string) => screen.getByTestId(`anomaly-row-${key}`);

  it('keeps the AI severity action separate from the target details', () => {
    renderPage();
    const target = within(row('ecommerce/cart-svc'));
    const calls: ChatAsk[] = [];
    const listen = (e: Event) => calls.push((e as CustomEvent<ChatAsk>).detail);
    window.addEventListener(CHAT_ASK_EVENT, listen);
    try {
      fireEvent.click(target.getByText('위험'));
      fireEvent.click(target.getByText(/12\.3/));
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.click(target.getByRole('button', { name: 'ecommerce/cart-svc' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByText('위험'));
    } finally { window.removeEventListener(CHAT_ASK_EVENT, listen); }
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call).toMatchObject({ send: true, hint: { kind: 'workload', focus: ['ecommerce/cart-svc'] } });
      expect(call.question).toMatch(/12.3.*10/);
    }
  });

  it('gives severity, value and threshold once', () => {
    renderPage();
    const { textContent, innerHTML } = row('ecommerce/cart-svc');
    expect(textContent).toBe('위험ecommerce/cart-svc재전송 12.3/GB, 기준 10');
    expect(innerHTML).not.toContain('uppercase');
  });

  it('is one row per target, with every signal in the row and in the panel', () => {
    pollData = { anomalies: [
      { ...anomalies[0], events: 5, bytes: 4e8 },
      { key: 'ecommerce/cart-svc', label: 'ecommerce/cart-svc', kind: 'timeout', metric: 'TIMEOUTS', value: 6, baseline: 5, severity: 'warn' },
    ] };
    renderPage();
    expect(screen.getAllByTestId(/^anomaly-row-/)).toHaveLength(1);
    expect(row('ecommerce/cart-svc').textContent).toBe('위험ecommerce/cart-svc재전송 12.3/GB, 기준 10, 400 MB에 5건타임아웃 6.0/GB, 기준 5');
    expect(screen.getByTestId('anomalies-list').textContent).toContain('대상 1개');
    fireEvent.click(row('ecommerce/cart-svc'));
    const panel = screen.getByTestId('anomaly-detail').textContent!;
    expect(panel).toContain('12.3/GB');
    expect(panel).toContain('6.0/GB');
  });

  it('puts the targets under their cluster', () => {
    pollData = { anomalies: [
      { ...anomalies[0], key: 'shop/a@blue', label: 'shop/a@blue', clusters: ['blue'] },
      { ...anomalies[0], key: 'shop/a@green', label: 'shop/a@green', clusters: ['green'] },
    ] };
    renderPage();
    expect(screen.getAllByRole('region').map((g) => g.textContent)).toEqual([
      'blue위험 1위험shop/a재전송 12.3/GB, 기준 10', 'green위험 1위험shop/a재전송 12.3/GB, 기준 10']);
  });

  it('shows what a spike is now and what it was before', () => {
    pollData = { anomalies: [{ key: 'shop/db', label: 'shop/db', kind: 'spike', metric: 'DATA_TRANSFERRED',
      value: 120e6, baseline: 24e6, severity: 'warn' }] };
    renderPage();
    expect(row('shop/db').textContent).toBe('주의shop/db데이터 전송량 급증: 120 MB, 직전 기간(24 MB)의 5.0배');
  });
});

describe('the chart of traffic and error rate', () => {
  const point = (key: string, retransmissions: number, timeouts: number, bytes = 1e9) =>
    ({ key, label: key, bytes, retransmissions, timeouts, retransRate: retransmissions / (bytes / 1e9), timeoutRate: timeouts / (bytes / 1e9) });
  const rates: ErrorRates = { total: 9, points: [point('ecommerce/cart-svc', 12.3, 0), point('shop/calm', 2, 3), point('shop/late', 0, 1)] };
  const points = () => screen.getAllByTestId(/^rate-point-/).map((p) => [p.getAttribute('data-testid')!.slice('rate-point-'.length), p.getAttribute('data-status')]);
  beforeEach(() => { pollData = { anomalies, rates }; });

  it('draws the targets with such an event, the anomalies last and with the severity of the list', () => {
    renderPage();
    expect(points()).toEqual([['shop/calm', null], ['ecommerce/cart-svc', 'critical']]);
    expect(screen.getByTestId('anomalies-rates').textContent).toContain('나머지 7개');
  });

  it('changes to the timeouts, whose severity is their own', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: ko['anomalies.kind.timeout'] }));
    expect(points()).toEqual([['shop/late', null], ['shop/calm', null]]);
  });

  it('opens the detail of an anomaly, and says the values of any point', async () => {
    renderPage();
    fireEvent.pointerEnter(screen.getByTestId('rate-point-shop/calm'));
    const chart = within(screen.getByTestId('anomalies-rates'));
    expect(chart.getByText('shop/calm')).toBeTruthy();
    expect(chart.getByText('2.0/GB')).toBeTruthy();
    fireEvent.click(screen.getByTestId('rate-point-shop/calm'));
    expect(screen.queryByTestId('anomaly-detail')).toBeNull();
    fireEvent.click(screen.getByTestId('rate-point-ecommerce/cart-svc'));
    expect(await screen.findByTestId('anomaly-detail')).toBeTruthy();
  });

  it('is not there without rates, and says so when no target had such an event', () => {
    pollData = { anomalies: [], rates: { total: 4, points: [] } };
    const { unmount } = renderPage();
    expect(screen.getByTestId('anomalies-rates').textContent).toContain('재전송이 있는 대상이 없습니다');
    unmount();
    pollData = { anomalies: [], insufficientPrior: true };
    renderPage();
    expect(screen.queryByTestId('anomalies-rates')).toBeNull();
  });
});
