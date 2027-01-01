import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clickAnalyze } from '@/components/chat/test-click';
import { ClusterProvider } from '@/components/ClusterContext';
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
type Reply = { data: unknown; error: string | null; loading: boolean };
const loading: Reply = { data: null, error: null, loading: true };
// What a url has answered; the same object on every render, as the real hook keeps it.
let answer: (url: string) => Reply = () => loading;
vi.mock('@/lib/use-polling', () => ({
  usePolling: (url: string | null) => {
    if (url) urls.push(url);
    return url ? answer(url) : loading;
  },
}));

beforeEach(() => {
  query = '';
  urls.length = 0;
  replace.mockReset();
  answer = () => loading;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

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

it('shows loading, not "no data", while the flows of a url are on their way', () => {
  render(view());
  const none = [ko['toplist.empty'], ko['chart.empty']];
  for (const text of none) expect(screen.queryByText(text)).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});

const flow = (pod: string, value: number) => ({
  edgeHash: pod, monitor: 'm1', metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ',
  bucket: '2026-12-30T10:00:00Z', value, unit: '',
  a: { podNamespace: 'shop', podName: pod }, b: { podNamespace: 'shop', podName: 'db' },
  traversedConstructs: [],
});
const answered: Reply = {
  data: { flows: [flow('cart', 1), flow('api', 2)] }, error: null, loading: false,
};

/** The page with the rows of the latest bucket, a detail open and the sort changed. */
async function openedOnLatest() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T10:07:00Z'));
  answer = (url) => (url.includes('10%3A00%3A00Z') ? answered : loading);
  const result = render(view());
  const table = () => within(screen.getByRole('table'));
  fireEvent.click(table().getByRole('button', { name: new RegExp(ko['flow.colA']) }));
  fireEvent.click(table().getByText('shop/api'));
  return result;
}
/** Past the next 5-minute grid line, noticed by the page's 30-second check. */
const nextBucket = () => act(() => { vi.advanceTimersByTime(5 * 60_000); });
const header = () => screen.getByRole('columnheader', { name: new RegExp(ko['flow.colA']) });

it('keeps an open detail and the chosen sort when only the latest bucket moves on', async () => {
  await openedOnLatest();
  const sorted = header().getAttribute('aria-sort');
  expect(sorted).not.toBe('none');
  await nextBucket();
  expect(flowsUrl()).toContain('10%3A05%3A00Z');
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(header().getAttribute('aria-sort')).toBe(sorted);
});

it('keeps the table with the held rows when the new bucket cannot be read', async () => {
  await openedOnLatest();
  answer = () => ({ data: null, error: 'boom', loading: false });
  await nextBucket();
  expect(screen.getAllByText(ko['common.error']).length).toBeGreaterThan(0);
  expect(screen.getByRole('table').textContent).toContain('shop/cart');
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it.each([
  ['flows.monitor', 'm1'],
  ['flows.limit', '50'],
] as const)('drops the held rows at once when %s is changed', async (label, value) => {
  await openedOnLatest();
  answer = () => loading;
  await nextBucket();
  expect(screen.getByRole('table').textContent).toContain('shop/cart');
  fireEvent.change(screen.getByLabelText(ko[label]), { target: { value } });
  expect(screen.queryByRole('table')).toBeNull();
});

it('asks the chat about the last hour of all flows, or about the pod on the screen', () => {
  const { rerender } = render(view());
  const lastHour = { range: '1h', namespace: 'all', category: 'all' };
  expect(clickAnalyze()).toMatchObject({ send: true, hint: { kind: 'traffic', view: lastHour } });
  query = 'ns=shop&pod=cart-1';
  rerender(view());
  expect(clickAnalyze()).toMatchObject({ question: expect.stringContaining('shop/cart-1'),
    hint: { kind: 'workload', focus: ['shop/cart-1'], view: lastHour } });
});

it('asks for the flows of the chosen cluster, also of a pod, and drops the monitor of another one', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T10:07:00Z'));
  window.history.replaceState(null, '', '/flows?cluster=blue');
  answer = (url) => (url.startsWith('/api/flows') ? answered : loading);
  const page = <ClusterProvider clusters={['blue', 'green']}><FlowsPage /></ClusterProvider>;
  const { rerender } = render(<LanguageProvider initialLang="ko">{page}</LanguageProvider>);
  // Nothing was asked before the choice was known.
  expect(urls.filter((u) => u.startsWith('/api/') && !u.includes('cluster=blue'))).toEqual([]);
  expect(flowsUrl()).toBe('/api/flows?limit=200&bucket=2026-12-30T10%3A00%3A00Z&cluster=blue');
  expect(urls.filter((u) => u.includes('/cost')).at(-1)).toBe('/api/analytics/cost?buckets=12&cluster=blue');

  fireEvent.change(screen.getByLabelText(ko['flows.monitor']), { target: { value: 'm1' } });
  expect(flowsUrl()).toContain('monitor=m1');
  answer = () => loading;
  fireEvent.change(screen.getByLabelText('클러스터'), { target: { value: 'green' } });
  expect(flowsUrl()).toBe('/api/flows?limit=200&bucket=2026-12-30T10%3A00%3A00Z&cluster=green');
  // The rows of the other cluster are gone at once, and so are its monitors.
  expect(screen.queryByRole('table')).toBeNull();
  expect(within(screen.getByLabelText(ko['flows.monitor'])).getAllByRole('option')).toHaveLength(1);

  query = 'ns=shop&pod=cart-1';
  rerender(<LanguageProvider initialLang="ko">{page}</LanguageProvider>);
  expect(flowsUrl()).toBe('/api/flows?limit=200&ns=shop&pod=cart-1&cluster=green');
});

it('says how many rows there are when the limit cuts them', () => {
  const two = (answered as { data: { flows: unknown[] } }).data.flows;
  const cut = { ...answered, data: { flows: two, total: 1234 } };
  answer = (url) => (url.startsWith('/api/flows') ? cut : loading);
  render(view());
  expect(screen.getByText(`전체 1,234건 중 ${two.length}건 표시`)).toBeTruthy();
});
