import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';
import { downloadText } from '@/lib/csv';
import type { Lang } from '@/lib/i18n/lang';
import { clickAnalyze } from '@/components/chat/test-click';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { NOW, report } from '@/lib/report/fixture';
import { parsePeriod } from '@/lib/report/period';
import { tOf } from '@/lib/report/test-words';
import type { PeriodReport } from '@/lib/report/types';
import ReportsPage from './page';

// Next keeps useSearchParams in step with replaceState.
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const listeners = new Set<() => void>();
  const replace = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args) => { replace(...args); listeners.forEach((l) => l()); };
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search, () => '')) };
});
vi.mock('@/lib/csv', async (original) => ({ ...(await original<object>()), downloadText: vi.fn() }));
const saved = vi.mocked(downloadText);

let answers: (url: URL) => { status: number; body: unknown };
const asked: string[] = [];
const ko = tOf('ko');

beforeEach(() => {
  asked.length = 0;
  sessionStorage.clear();
  saved.mockClear();
  answers = (url) => ({ status: 200, body: report({ namespace: url.searchParams.get('ns'), cluster: url.searchParams.get('cluster') }) });
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    asked.push(input);
    const { status, body } = answers(new URL(input, 'http://localhost'));
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function open(query = '', lang: Lang = 'ko', clusters: string[] = []) {
  window.history.replaceState(null, '', `/reports${query}`);
  await act(async () => { render(<LanguageProvider initialLang={lang}><ClusterProvider clusters={clusters}><ReportsPage /></ClusterProvider></LanguageProvider>); });
}
const choose = async (label: string, value: string) => {
  await act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });
};
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

describe('the period', () => {
  it('is the last closed week without a choice', async () => {
    await open();
    expect(asked).toEqual(['/api/reports/period?type=week&from=2026-12-21']);
    expect(screen.getByRole('heading', { name: '네트워크 운영 리포트' })).toBeTruthy();
    const weeks = within(screen.getByLabelText('주')).getAllByRole('option').map((o) => o.textContent);
    expect(weeks[0]).toBe('2026. 12. 21.부터 2026. 12. 27.까지');
    expect(weeks.at(-1)).toBe('2026. 7. 13.부터 2026. 7. 19.까지');
  });

  it('is written into a link that does not name it, or the link would open another one next week', async () => {
    await open();
    expect(window.location.search).toBe('?type=week&from=2026-12-21');
    cleanup();
    await open('?type=month&ns=shop');
    expect(window.location.search).toBe('?type=month&from=2026-11-01&ns=shop');
    expect(asked).toEqual(['/api/reports/period?type=week&from=2026-12-21', '/api/reports/period?type=month&from=2026-11-01&ns=shop']);
    cleanup();
    await open('?type=year');
    expect(window.location.search).toBe('?type=year'); // a wrong link stays as it is
  });

  it('comes from the link, with the namespace', async () => {
    await open('?type=month&from=2026-11-01&ns=shop');
    expect(asked).toEqual(['/api/reports/period?type=month&from=2026-11-01&ns=shop']);
    expect((screen.getByLabelText('월') as HTMLSelectElement).selectedOptions[0].textContent).toBe('2026년 11월');
    expect((screen.getByLabelText('네임스페이스') as HTMLSelectElement).value).toBe('shop');
  });

  it('goes into the link when it is chosen', async () => {
    await open();
    await choose('주', '2026-12-14');
    expect(window.location.search).toBe('?type=week&from=2026-12-14');
    await choose('네임스페이스', 'shop');
    expect(window.location.search).toBe('?type=week&from=2026-12-14&ns=shop');
    await choose('종류', 'month');
    expect(window.location.search).toBe('?type=month&from=2026-11-01&ns=shop');
    await choose('네임스페이스', '');
    expect(asked.slice(1)).toEqual([
      '/api/reports/period?type=week&from=2026-12-14', '/api/reports/period?type=week&from=2026-12-14&ns=shop',
      '/api/reports/period?type=month&from=2026-11-01&ns=shop', '/api/reports/period?type=month&from=2026-11-01',
    ]);
  });

  it('of chosen dates starts from the one on screen and is read when both are set', async () => {
    await open('?type=week&from=2026-12-14');
    await choose('종류', 'custom');
    expect(asked.at(-1)).toBe('/api/reports/period?type=custom&from=2026-12-14&to=2026-12-20');
    const before = asked.length;
    await choose('시작일', '2026-12-01');
    await choose('종료일', '2026-12-09');
    expect(asked.length).toBe(before);
    await press('리포트 만들기');
    expect(asked.slice(before)).toEqual(['/api/reports/period?type=custom&from=2026-12-01&to=2026-12-09']);
    expect(window.location.search).toBe('?type=custom&from=2026-12-01&to=2026-12-09');
  });

  it.each([
    ['?type=week&from=2026-12-22', 'start'], ['?type=month&from=2026-12-01', 'open'], ['?type=custom&from=2026-10-01&to=2026-12-01', 'length'],
    ['?type=year', 'format'], ['?type=week&from=2026-07-06', 'archive'],
  ])('%s is explained without asking the server', async (query, code) => {
    await open(query);
    expect(asked).toEqual([]);
    expect(screen.getByRole('alert').textContent).toBe(ko(`reports.error.${code}`, { day: '2026. 7. 12.' }));
    await choose('종류', 'month');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('and the namespace of a wrong link are explained with the code of the server', async () => {
    answers = () => ({ status: 400, body: { error: 'namespace' } });
    await open('?ns=A_B');
    expect(screen.getByRole('alert').textContent).toBe(ko('reports.error.namespace'));
  });

  it('that could not be read says so without the text of the server', async () => {
    answers = () => ({ status: 500, body: { error: 'internal error' } });
    await open();
    expect(screen.getByRole('alert').textContent).toBe(ko('reports.error.other'));
    expect(screen.getByRole('button', { name: 'Markdown 다운로드' })).toHaveProperty('disabled', true);
  });
});

it('says how long it takes while the report is made', async () => {
  let arrive = (_: Response) => {};
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { arrive = resolve; })));
  await open();
  expect(screen.getByRole('status').textContent).toBe(ko('reports.making'));
  await act(async () => { arrive(new Response(JSON.stringify(report()))); });
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByTestId('report-doc')).toBeTruthy();
});

describe('the files', () => {
  it('have the content of the screen', async () => {
    await open();
    await press('Markdown 다운로드');
    expect(saved.mock.calls[0]).toEqual(['nfm-report-week-2026-12-21.md', expect.stringContaining('| AZ 내부 | 14 GB |'), 'text/markdown']);
    await press('CSV 다운로드: 범주별 전송량');
    const [name, text] = saved.mock.calls[1];
    expect(name).toBe('nfm-report-week-2026-12-21-categories.csv');
    // Excel reads Korean only with the mark at the start.
    expect(text).toMatch(/^\uFEFF범주,이번 기간 \(bytes\)/);
  });

  it('get their name from the title of the page while it is printed', async () => {
    document.title = 'NFM Dashboard';
    window.print = vi.fn(() => {
      window.dispatchEvent(new Event('beforeprint'));
      expect(document.title).toBe('nfm-report-week-2026-12-21');
      window.dispatchEvent(new Event('afterprint'));
    });
    await open();
    await press(/PDF로 저장/);
    expect(window.print).toHaveBeenCalledOnce();
    expect(document.title).toBe('NFM Dashboard');
  });
});

describe('the document', () => {
  const doc = () => screen.getByTestId('report-doc');

  it('has its sections in order, and the four main numbers', async () => {
    await open();
    expect(within(doc()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['요약', '조치 항목', '전송량', '신뢰성', '비용', '부록']);
    const stats = within(screen.getByTestId('report-stats')).getAllByRole('definition').map((d) => d.textContent);
    expect(stats).toEqual([
      '24 GB', '직전 기간 21 GB, 변화 +14.3%', '2.5', '직전 기간 1.7, 변화 +50.0%',
      '0.7', '직전 기간 0.0, 변화 새로 생김', '$0.10', '직전 기간 $0.07, 변화 +42.9%',
    ]);
  });

  it('leads from an action item to its data and to the assistant', async () => {
    const questions: string[] = [];
    const hints: unknown[] = [];
    const listen = (e: Event) => {
      const { question, hint, send } = (e as CustomEvent<ChatAsk>).detail;
      questions.push(question);
      hints.push({ ...hint, send });
    };
    window.addEventListener(CHAT_ASK_EVENT, listen);
    await open();
    const item = within(screen.getByTestId('report-problems')).getByRole('listitem');
    expect(item.textContent).toContain('위험');
    expect(item.textContent).toContain('2026. 12. 21. 00:00부터 2026. 12. 27. 23:55까지, 7일 중 7일, 타임아웃이 난 Pod 4개');
    expect(within(item).getByRole('link').getAttribute('href')).toBe('/network?namespace=shop&range=7d');
    fireEvent.click(within(item).getByRole('button', { name: /AI에 질문/ }));
    window.removeEventListener(CHAT_ASK_EVENT, listen);
    expect(questions).toEqual([expect.stringContaining('default/kubernetes ↔ shop/agent')]);
    // The report as figures, and the question is left to the user to send.
    expect(hints).toEqual([expect.objectContaining({ kind: 'report', exact: true, report: expect.objectContaining({ type: 'week', from: '2026-12-21' }), send: undefined })]);
  });

  it('keeps the other parts when one could not be read', async () => {
    answers = () => ({ status: 200, body: report({ pairs: null, actions: null }) });
    await open();
    expect(within(screen.getByTestId('report-traffic')).getByText('읽지 못함')).toBeTruthy();
    expect(within(screen.getByTestId('report-problems')).getByText('읽지 못함')).toBeTruthy();
    expect(within(screen.getByTestId('report-categories')).getByText('58.3%')).toBeTruthy();
  });

  it('warns when data is missing', async () => {
    const r = report();
    r.coverage!.buckets.current.received = 1800;
    answers = () => ({ status: 200, body: r });
    await open();
    expect(doc().textContent).toContain('비교에 주의');
    expect(doc().textContent).toContain('이번 기간 수집률은 89.3%');
  });

  it.each(['ko', 'en'] as const)('has every text in %s', async (lang) => {
    const variants: Partial<PeriodReport>[] = [
      {}, { daily: null, namespaces: null, pairs: null, actions: null, coverage: null, cloudwatch: null },
      { period: parsePeriod({ type: 'week', from: '2026-07-13' }, NOW), cloudwatch: 'scoped', namespace: 'shop' },
    ];
    variants.push({ cluster: 'blue', period: { ...report().period, prior: null }, priorUncollected: true },
      { coverage: { ...report().coverage!, lacking: ['green'] } });
    for (const over of variants) {
      answers = () => ({ status: 200, body: report(over) });
      await open('', lang);
      // t() answers with the key itself when a text is missing.
      expect(document.body.textContent).not.toMatch(/\breports?\.[a-z]|undefined|NaN|\{\w+\}|\[object/);
      cleanup();
    }
  });
});

describe('the chat', () => {
  it('is asked about the report on the screen, once it is there', async () => {
    await open('?type=week&from=2026-12-21&ns=shop');
    expect(clickAnalyze()).toMatchObject({ send: true, hint: { kind: 'report', report: { type: 'week', from: '2026-12-21', ns: 'shop' } } });
    cleanup();
    answers = () => ({ status: 500, body: {} });
    await open('?type=week&from=2026-12-21');
    expect(clickAnalyze()).toBeUndefined();
  });
});

describe('the cluster', () => {
  const CLUSTERS = ['blue', 'green'];
  const saved = () => JSON.parse(sessionStorage.getItem('nfm-analytics-filters') ?? '{}').cluster;
  const save = (cluster: string) => sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ cluster }));

  it('is that of the other pages where no link names a report', async () => {
    save('blue');
    await open('', 'ko', CLUSTERS);
    expect(asked).toEqual(['/api/reports/period?type=week&from=2026-12-21&cluster=blue']);
    expect(window.location.search).toBe('?type=week&from=2026-12-21&cluster=blue');
    expect(screen.getByTestId('report-doc').textContent).toContain('클러스터 blue');
  });

  it('of a link is the one it says, and a link without one means all: it opens the same report for everybody', async () => {
    save('blue');
    await open('?type=week&from=2026-12-21&ns=shop', 'ko', CLUSTERS);
    expect(asked).toEqual(['/api/reports/period?type=week&from=2026-12-21&ns=shop']);
    expect(saved()).toBe('all'); // the links of the document lead to what it shows
    cleanup();
    await open('?type=week&from=2026-12-21&cluster=green', 'ko', CLUSTERS);
    expect(asked[1]).toBe('/api/reports/period?type=week&from=2026-12-21&cluster=green');
    expect(saved()).toBe('green');
  });

  it('goes into the link when it is chosen, and stays with every other choice', async () => {
    await open('?type=week&from=2026-12-21&ns=shop', 'ko', CLUSTERS);
    await choose('클러스터', 'green');
    expect(window.location.search).toBe('?type=week&from=2026-12-21&cluster=green&ns=shop');
    await choose('주', '2026-12-14');
    await choose('종류', 'month');
    await choose('네임스페이스', '');
    expect(window.location.search).toBe('?type=month&from=2026-11-01&cluster=green');
    await choose('클러스터', 'all');
    expect(asked.at(-1)).toBe('/api/reports/period?type=month&from=2026-11-01');
    expect(clickAnalyze()?.hint).toMatchObject({ report: { type: 'week', from: '2026-12-21' } });
  });

  it('has no control for a single one, and one to leave a cluster that is not collected', async () => {
    await open('', 'ko', ['blue']);
    expect(screen.queryByLabelText('클러스터')).toBeNull();
    cleanup();
    answers = () => ({ status: 400, body: { error: 'cluster' } });
    await open('?type=week&from=2026-12-21&cluster=gone', 'ko', CLUSTERS);
    expect(screen.getByRole('alert').textContent).toBe(ko('reports.error.cluster'));
    expect((screen.getByLabelText('클러스터') as HTMLSelectElement).value).toBe('gone');
  });

  it('without data in the period has no document of zeros and nothing to save or to explain', async () => {
    const { coverage } = report();
    const buckets = { current: { received: 0, expected: 2016 }, prior: null };
    answers = () => ({ status: 200, body: report({ cluster: 'blue', coverage: { ...coverage!, buckets } }) });
    await open('?type=week&from=2026-12-21&cluster=blue', 'ko', CLUSTERS);
    expect(screen.getByRole('status').textContent).toBe(ko('reports.nothing', { name: 'blue' }));
    expect(screen.queryByTestId('report-doc')).toBeNull();
    expect(screen.getByRole('button', { name: 'Markdown 다운로드' })).toHaveProperty('disabled', true);
    expect(clickAnalyze()).toBeUndefined();
  });

  it('that lacked data is named under the title and in the file', async () => {
    answers = () => ({ status: 200, body: report({ coverage: { ...report().coverage!, lacking: ['green'] } }) });
    await open('?type=week&from=2026-12-21', 'ko', CLUSTERS);
    const note = '통신별 변화를 비교하지 않은 클러스터: green';
    expect(screen.getByTestId('report-doc').textContent).toContain(note);
    await press('Markdown 다운로드');
    expect(vi.mocked(downloadText).mock.calls[0][1]).toContain(note);
  });
});
