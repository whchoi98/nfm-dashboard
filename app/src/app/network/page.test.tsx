// /network reads and writes the shared filters; the real usePolling runs, so the
// fetched urls show what the page actually asks for on load.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { NetPair } from '@/lib/analytics/network-analytics';
import NetworkPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

let pairs: NetPair[];
const fetchMock = vi.fn((url: string) =>
  Promise.resolve(
    Response.json(
      url === '/api/topology'
        ? { nodes: [{ namespace: 'shop' }] }
        : { pairs, totalBytes: 0, totalRetrans: 0, retransRateOverall: 0 },
    ),
  ),
);
const networkUrls = () =>
  fetchMock.mock.calls.map(([url]) => url).filter((u) => u.startsWith('/api/network'));
const radio = (name: string, value: string) =>
  document.querySelector<HTMLInputElement>(`input[name="facet-${name}"][value="${value}"]`)!;

beforeEach(() => {
  pairs = [];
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

it('restores scopes and the metric from a shared link, ignoring an invalid scope', async () => {
  window.history.replaceState(null, '', '/network?src=namespace&dst=bad&netMetric=throughput&range=1h&namespace=all');
  render(<LanguageProvider><NetworkPage /></LanguageProvider>);
  await waitFor(() => expect(networkUrls()).toEqual(['/api/network?buckets=12&src=namespace&dst=service&metric=throughput']));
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

it('asks for the chosen cluster and lets it be changed', async () => {
  window.history.replaceState(null, '', '/network?range=1h&namespace=all&cluster=blue');
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><NetworkPage /></ClusterProvider></LanguageProvider>);
  await waitFor(() => expect(networkUrls()).toEqual(['/api/network?buckets=12&cluster=blue&src=service&dst=service&metric=volume']));
  await act(async () => fireEvent.change(screen.getByLabelText('클러스터'), { target: { value: 'green' } }));
  expect(networkUrls().at(-1)).toContain('&cluster=green&');
});

describe('the retransmission rate of a pair', () => {
  const pair = (source: string, retransRate: number, health: NetPair['health']): NetPair => ({
    source, dest: 'shop/db', bytes: 3e9, throughput: 1, retransmissions: 1, retransRate, rtt: null, health, spark: [1, 2],
  });
  const rates = async (lang: 'ko' | 'en') => {
    pairs = [pair('a', 0, 'ok'), pair('b', 4.9, 'ok'), pair('c', 5, 'warn'), pair('d', 5025.31, 'danger')];
    render(<LanguageProvider initialLang={lang}><NetworkPage /></LanguageProvider>);
    const table = await screen.findByRole('table');
    return within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[3]);
  };

  it('is a plain number, with a mark only from the threshold on', async () => {
    const cells = await rates('ko');
    // The heading says "per GB", so the cells do not repeat it.
    expect(cells.map((c) => c.textContent)).toEqual(['0.0', '4.9', '주의5.0', '위험5,025.3']);
    expect(cells.map((c) => c.querySelectorAll('[style*="background"]').length)).toEqual([0, 0, 1, 1]);
  });

  it.each([
    ['ko', 'GB당 재전송이 5건 이상이면 주의, 10건 이상이면 위험으로 표시합니다. 모두 5건보다 적으면 표시하지 않습니다'],
    ['en', 'Marked as a warning from 5 retransmissions per GB, as critical from 10. Fewer than 5 in total are not marked'],
  ] as const)('names the thresholds of the marks in %s', async (lang, note) => {
    await rates(lang);
    expect(screen.getByText(note)).toBeTruthy();
  });

  it('shows a missing name as a word in the hint too', async () => {
    pairs = [pair('unknown', 0, 'ok')];
    render(<LanguageProvider><NetworkPage /></LanguageProvider>);
    expect((await screen.findByText('알 수 없음')).getAttribute('title')).toBe('알 수 없음');
  });
});

describe('the two ends of a pair', () => {
  const pair = (over: Partial<NetPair> = {}): NetPair => ({
    source: 'shop/web', dest: 'shop/db', bytes: 3e9, throughput: 1, retransmissions: 1, retransRate: 1, rtt: null, health: 'ok', spark: [], ...over,
  });
  const show = async (rows: NetPair[]) => {
    pairs = rows;
    render(<LanguageProvider><NetworkPage /></LanguageProvider>);
    return (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
  };

  it('are the local and the remote side: NFM does not say who opened the connection', async () => {
    expect(await show([pair()])).toEqual(['로컬', '원격', '전송량', '재전송/GB', '추세']);
    expect(document.body.textContent).not.toMatch(/출발지|목적지/);
  });

  it('have an RTT only when NFM reported one', async () => {
    await show([pair()]);
    expect(screen.queryByTestId('net-metric-rtt')).toBeNull();
    cleanup();
    expect(await show([pair({ rtt: 1200 })])).toContain('RTT');
    expect(screen.getByTestId('net-metric-rtt')).toBeTruthy();
  });
});
