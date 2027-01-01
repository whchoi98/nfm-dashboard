import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clickAnalyze } from '@/components/chat/test-click';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import HistoryPage from './page';

let link = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(link) }));

const LONG = 'a-name-of-more-than-sixty-characters-without-any-space-to-break-the-line-at';

afterEach(() => {
  link = '';
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  cleanup();
  vi.unstubAllGlobals();
});

const show = (clusters: string[] = []) => render(<LanguageProvider><ClusterProvider clusters={clusters}><HistoryPage /></ClusterProvider></LanguageProvider>);
const run = () => fireEvent.click(screen.getByTestId('history-run'));

it('starts no query by itself and says that every query costs money', () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  show();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByText(ko['history.hint'])).toBeTruthy();
  expect(screen.getByText(ko['history.prompt'])).toBeTruthy();
});

it('starts one query at a time', () => {
  const fetchMock = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetchMock);
  show();
  run();
  expect(screen.getByTestId('history-run').textContent).toBe(ko['history.loading']);
  run();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('shows a failure as readable text with an icon', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ error: 'x' }, { status: 500 }));
  show();
  run();
  const failure = await screen.findByRole('alert');
  expect(failure.textContent).toBe(ko['common.error']);
  expect(failure.querySelector('svg')).not.toBeNull();
  // The status colors are pastels: as a text color they cannot be read on a light card.
  expect(failure.getAttribute('style')).toBeNull();
});

it.each([
  ['monitor', '모니터에는'], ['namespace', '네임스페이스에는'], ['date', '날짜'], ['cluster', '수집 설정에 없는 클러스터'],
])('explains a refused %s in the language of the page', async (code, words) => {
  vi.stubGlobal('fetch', async () => Response.json({ error: `invalid ${code}`, code }, { status: 400 }));
  show();
  run();
  const failure = await screen.findByRole('alert');
  expect(failure.textContent).toContain(words);
  expect(failure.textContent).not.toContain('invalid');
});

it('shows a cut value in full on hover', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({ columns: ['a_pod'], rows: [[LONG]], scannedBytes: 10, queryId: 'q' }));
  show();
  run();
  expect((await screen.findByTitle(LONG)).textContent).toBe(LONG);
});

it('takes the days and the namespace of a link, and still waits for the button', async () => {
  const fetchMock = vi.fn(async (_url: string) => Response.json({ columns: [], rows: [], scannedBytes: 0, queryId: 'q' }));
  vi.stubGlobal('fetch', fetchMock);
  link = 'from=2026-10-31&to=2026-11-30&namespace=shop';
  show();
  expect(fetchMock).not.toHaveBeenCalled();
  run();
  expect(fetchMock.mock.calls[0][0]).toBe('/api/history?from=2026-10-31&to=2026-11-30&namespace=shop');
  expect(await screen.findByText(ko['history.empty'] ?? ko['chart.empty'])).toBeTruthy();
});

it('keeps the last seven days when a day of the link is none', () => {
  link = 'from=x&to=2026-11-30';
  show();
  expect((screen.getByTestId('history-from') as HTMLInputElement).value).toMatch(/^\d{4}-\d\d-\d\d$/);
  expect((screen.getByTestId('history-to') as HTMLInputElement).value).not.toBe('2026-11-30');
});

it('asks the chat for a report of the finished days, and says when there is none', () => {
  link = 'from=2026-10-31&to=2026-11-30&namespace=shop';
  show();
  expect(clickAnalyze()?.hint).toMatchObject({ kind: 'report', report: { type: 'custom', from: '2026-10-31', to: '2026-11-30', ns: 'shop' } });
  cleanup();
  link = 'from=2026-01-01&to=2026-01-02';
  show();
  expect(clickAnalyze()).toBeUndefined();
  expect(screen.getByTestId('page-analyze').title).toBe(ko['analyze.unavailable.history']);
});

it('reads the cluster that the pages share, and a choice keeps what was typed', async () => {
  const fetchMock = vi.fn(async (_url: string) => Response.json({ columns: [], rows: [], scannedBytes: 0, queryId: 'q' }));
  vi.stubGlobal('fetch', fetchMock);
  sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ cluster: 'blue' }));
  show(['blue', 'green']);
  fireEvent.change(screen.getByTestId('history-from'), { target: { value: '2026-10-31' } });
  fireEvent.change(screen.getByTestId('history-to'), { target: { value: '2026-11-30' } });
  run();
  expect(fetchMock.mock.calls[0][0]).toBe('/api/history?from=2026-10-31&to=2026-11-30&cluster=blue');
  await screen.findByText(ko['history.empty']);
  fireEvent.change(screen.getByLabelText('클러스터'), { target: { value: 'green' } });
  expect(window.location.search).toBe('?cluster=green');
  run();
  expect(fetchMock.mock.calls[1][0]).toBe('/api/history?from=2026-10-31&to=2026-11-30&cluster=green');
  expect(clickAnalyze()?.hint).toMatchObject({ report: { from: '2026-10-31', to: '2026-11-30', cluster: 'green' } });
});

it('has no control for a single cluster', () => {
  show(['blue']);
  expect(screen.queryByLabelText('클러스터')).toBeNull();
});
