import { useSyncExternalStore } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Incident, IncidentDetail, IncidentEvent, IncidentRow, JudgeStatus } from '@/lib/incidents/types';
import IncidentsPage from './page';

// The address of the browser, as Next hands it to the page: also after pushState and the back button.
vi.mock('next/navigation', () => {
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); tell(); };
  }
  window.addEventListener('popstate', tell);
  const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) };
});

const NOW = Date.parse('2026-12-31T06:10:00Z');
const ID = '20261231-0405-7k2m';
const target = (name: string, more = {}) => ({ key: `service:${name}`, name, kind: 'service' as const, namespace: name.split('/')[0], since: '2026-12-31T04:05:00.000Z', fresh: true, told: true, ...more });
const base: Incident = {
  id: ID, scope: 'flows', state: 'active', outcome: null, start: '2026-12-31T04:05:00.000Z', last: '2026-12-31T06:00:00.000Z', endedAt: null,
  targets: [target('shop/cart'), target('shop/redis')], kinds: ['retrans'], toldKinds: ['retrans'], peaks: { retrans: 152 }, restarts: 2, nth: 3, noTraffic: false,
  clusters: ['blue'], vpcs: ['vpc-a'], told: true, messageAt: '2026-12-31T04:36:00.000Z', sentAt: '2026-12-31T04:36:10.000Z', held: null,
  figures: {
    at: '2026-12-31T04:35:00.000Z',
    targets: [{ key: 'service:shop/cart', name: 'shop/cart', rates: { retrans: { value: 152, bar: 10 } }, now: { retrans: 1230, timeouts: 4, bytes: 8_100_000_000, buckets: 9 }, before: { retrans: 3, timeouts: 0, bytes: 7_000_000_000, buckets: 1 } }],
    connections: [{ a: { name: 'shop/cart', pod: 'cart-1', az: 'apne2-az1', node: 'ip-a', vpc: 'vpc-a' }, b: { name: 'shop/redis', pod: 'redis-0', az: 'apne2-az3', node: 'ip-b', vpc: 'vpc-a' }, port: 6379, category: 'INTER_AZ', cluster: 'blue', retrans: 1200, timeouts: 4, bytes: 5_000_000_000 }],
    nodes: [], azs: [],
  },
  analysis: { ko: '재전송이 한 연결에 몰려 있습니다.', en: 'One connection has the retransmissions.', at: '2026-12-31T04:36:05.000Z' },
};
const row = (id: string, over: Partial<IncidentRow> = {}): IncidentRow => {
  const { figures: _figures, analysis: _analysis, ...rest } = base;
  return { ...rest, id, owner: null, ...over };
};
const ROWS = [
  row('b', { state: 'stopped', targets: [target('batch/export')], kinds: ['timeout'], last: '2026-12-31T05:00:00.000Z', owner: 'hong', noTraffic: true }),
  row(ID, {}),
  row('c', { state: 'ended', endedAt: '2026-12-31T01:00:00.000Z', targets: [target('shop/old')], kinds: ['spike'], last: '2026-12-30T01:00:00.000Z', restarts: 0, told: true, sentAt: null, held: 'off', outcome: 'notReturned' }),
];
const JUDGE: JudgeStatus = { cycleTs: '2026-12-31T06:05:00.000Z', sending: true, waitingSince: null, lastMessageAt: null };
const event = (kind: IncidentEvent['kind'], at: string, more: Partial<IncidentEvent> = {}): IncidentEvent => ({ incident: ID, kind, at, ...more });
const detail = (over: Partial<Incident> = {}, more: Partial<IncidentDetail> = {}): IncidentDetail => ({
  incident: { ...base, ...over }, owner: null, known: [], events: [event('start', base.start, { targets: ['service:shop/cart'], kinds: ['retrans'], rates: { retrans: { value: 152, bar: 10 } } })], ...more,
});

let list: { status: number; body: unknown };
let one: { status: number; body: unknown } | Promise<never>;
let written: { status: number; body: unknown } | Error;
const sent: { url: string; body: unknown }[] = [];
const asked: string[] = [];
const answer = (body: IncidentDetail) => ({ status: 200, body });
const json = ({ status, body }: { status: number; body: unknown }) => ({ ok: status < 400, status, json: async () => body }) as Response;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  sent.length = 0;
  asked.length = 0;
  list = { status: 200, body: { items: ROWS, judge: JUDGE } };
  one = { status: 200, body: detail() };
  written = { status: 200, body: detail({}, { owner: 'kim' }) };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      expect(new Headers(init.headers).get('content-type')).toBe('application/json');
      if (written instanceof Error) throw written;
      return json(written);
    }
    asked.push(url);
    return json(await (url.startsWith('/api/incidents/') ? one : list));
  }));
  window.history.replaceState(null, '', '/incidents');
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

const open = (lang: 'ko' | 'en' = 'ko', clusters: string[] = []) =>
  render(<LanguageProvider initialLang={lang}><ClusterProvider clusters={clusters}><IncidentsPage /></ClusterProvider></LanguageProvider>);
const rows = () => screen.queryAllByTestId('incident-row').map((r) => r.textContent!);
const cells = (n: number) => within(screen.getAllByTestId('incident-row')[n]).getAllByRole('cell').map((c) => c.textContent);
const panel = async () => within(await screen.findByRole('dialog'));
const openPanel = async (id = ID, lang: 'ko' | 'en' = 'ko') => {
  window.history.replaceState(null, '', `/incidents?id=${id}`);
  open(lang);
  await screen.findByTestId('incident-facts');
  return panel();
};

describe('the chart of the time', () => {
  const bars = () => screen.getAllByTestId(/^incident-bar-/).map((b) => [b.getAttribute('data-testid')!.slice('incident-bar-'.length), b.getAttribute('data-state')]);

  it('has a bar per row, what goes on first', async () => {
    open();
    await screen.findByTestId('incidents-chart');
    expect(bars()).toEqual([[ID, 'active'], ['b', 'stopped'], ['c', 'ended']]);
  });

  it('follows the filters of the list', async () => {
    open();
    await screen.findByTestId('incidents-chart');
    fireEvent.click(screen.getByRole('tab', { name: '멈춤 1' }));
    expect(bars()).toEqual([['b', 'stopped']]);
  });

  it('counts what was over before the period and has no bar', async () => {
    list = { status: 200, body: { items: [...ROWS, row('d', { state: 'ended', start: '2026-12-22T01:00:00.000Z', last: '2026-12-23T09:00:00.000Z', endedAt: '2026-12-24T09:00:00.000Z' })], judge: JUDGE } };
    open();
    const chart = await screen.findByTestId('incidents-chart');
    expect(bars()).toHaveLength(3);
    expect(chart.textContent).toContain('1건은 이 기간이 시작되기 전에 멈춰서');
  });

  it('says what a bar is and opens it', async () => {
    open();
    const chart = await screen.findByTestId('incidents-chart');
    fireEvent.pointerEnter(screen.getByTestId('incident-bar-b'));
    for (const text of ['batch/export', '멈춤', '타임아웃', '2026-12-31 14:00']) expect(chart.textContent).toContain(text);
    fireEvent.click(screen.getByTestId(`incident-bar-${ID}`));
    expect(window.location.search).toBe(`?id=${ID}`);
  });

  it('is not there without a row', async () => {
    list = { status: 200, body: { items: [], judge: JUDGE } };
    open();
    await waitFor(() => expect(screen.getByTestId('incidents-judge')).toBeTruthy());
    expect(screen.queryByTestId('incidents-chart')).toBeNull();
  });
});

describe('the list', () => {
  it('previews only matching incidents, including judge time, repeated activity and direct links', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'HONG' } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('batch/export');
    fireEvent.click(screen.getByRole('button', { name: '검색 조건 지우기' }));
    fireEvent.click(screen.getByRole('button', { name: '담당자 없음' }));
    fireEvent.click(screen.getByRole('button', { name: '반복 발생' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'REDIS' } });
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '인수인계 요약' }));
    const text = (await panel()).getByRole<HTMLTextAreaElement>('textbox').value;
    expect(text).toContain('2026-12-31 15:05');
    expect(text).toContain('다시 시작 2회');
    expect(text).toContain('/incidents?id=' + ID);
    expect(text).not.toMatch(/shop\/old|batch\/export|hong/);
    expect(sent).toHaveLength(0);
  });

  it('warns about old judgments and offers no handoff without a successful read', async () => {
    list = { status: 200, body: { items: ROWS, judge: { ...JUDGE, cycleTs: base.start } } };
    open('en');
    fireEvent.click(await screen.findByRole('button', { name: 'Shift handoff' }));
    expect((await panel()).getByRole<HTMLTextAreaElement>('textbox').value).toContain('overdue');
    cleanup();
    list = { status: 500, body: {} };
    open();
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: '인수인계 요약' })).toBeNull();
  });
  it('has what goes on first, with state, targets, problem, times, restarts and owner', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    expect(cells(0)).toEqual(['진행 중', 'shop/cart, shop/redis', '재전송', '2026-12-31 13:05', '2026-12-31 15:00', '2', '없음']);
    expect(cells(1)).toEqual(['멈춤트래픽 없음', 'batch/export', '타임아웃', '2026-12-31 13:05', '2026-12-31 14:00', '2', 'hong']);
    expect(cells(2)[0]).toBe('종료돌아오지 않음');
    // Only what goes on is a pill with an icon.
    expect(screen.getAllByTestId('incident-row').map((r) => r.querySelectorAll('svg.lucide-triangle-alert').length)).toEqual([1, 0, 0]);
  });

  it('counts each state and shows the chosen one', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['진행 중 1', '멈춤 1', '종료 1', '전체 3']);
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'false', 'false', 'true']);
    fireEvent.click(tabs[1]);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('batch/export');
  });

  it('filters by namespace and by what was sent, and counts what is left', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    const namespace = screen.getByLabelText('네임스페이스');
    expect(within(namespace).getAllByRole('option').map((o) => o.textContent)).toEqual(['전체', 'batch', 'shop']);
    fireEvent.change(namespace, { target: { value: 'shop' } });
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('메시지를 보낸 이상만'));
    expect(rows()).toHaveLength(1);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['진행 중 1', '멈춤 0', '종료 0', '전체 1']);
    fireEvent.click(screen.getAllByRole('tab')[1]);
    expect(screen.getByText('조건에 맞는 이상이 없습니다')).toBeTruthy();
  });

  it('shows the incidents of one cluster, with what belongs to no cluster, and counts the others', async () => {
    list = { status: 200, body: { items: [
      row(ID), row('b', { targets: [target('batch/export@green')], clusters: ['green'] }),
      row('both', { targets: [target('shop/a@blue'), target('shop/b@green')], clusters: ['blue', 'green'] }),
      row('alarm', { scope: 'health', targets: [target('an-alarm', { kind: 'alarm', namespace: null })], clusters: [] }),
      row('vpc', { targets: [target('shop/vpc')], clusters: [] }),
    ], judge: JUDGE } };
    window.history.replaceState(null, '', '/incidents?cluster=blue');
    open('ko', ['blue', 'green']);
    await screen.findAllByTestId('incident-row');
    const names = () => screen.getAllByTestId('incident-row').map((_, i) => cells(i)[1]).sort();
    expect(names()).toEqual(['an-alarm', 'shop/a@blue, shop/b@green', 'shop/cart, shop/redis']);
    const note = () => screen.queryByTestId('incidents-hidden')?.textContent ?? null;
    expect(note()).toContain('다른 클러스터의 이상 2건은 표시하지 않았습니다');
    // Only what the other filters would show is counted.
    fireEvent.change(screen.getByLabelText('네임스페이스'), { target: { value: 'batch' } });
    expect(note()).toContain('다른 클러스터의 이상 1건은 표시하지 않았습니다');
    fireEvent.change(screen.getByLabelText('네임스페이스'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '모든 클러스터 보기' }));
    expect(names()).toHaveLength(5);
    expect(note()).toBeNull();
    expect(screen.getByLabelText<HTMLSelectElement>('클러스터').value).toBe('all');
  });

  it('asks for the last seven days, or for another period', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    expect(asked[0]).toBe(`/api/incidents?from=${encodeURIComponent('2026-12-24T06:10:00.000Z')}`);
    const period = screen.getByLabelText('기간');
    expect(within(period).getAllByRole('option').map((o) => o.textContent)).toEqual(['최근 24시간', '최근 7일', '최근 30일', '최근 90일']);
    fireEvent.change(period, { target: { value: '30' } });
    await waitFor(() => expect(asked.at(-1)).toBe(`/api/incidents?from=${encodeURIComponent('2026-12-01T06:10:00.000Z')}`));
  });

  it('keeps the chosen namespace when the next period has nothing of it, and drops what ended before the period', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    fireEvent.change(screen.getByLabelText('네임스페이스'), { target: { value: 'batch' } });
    list = { status: 200, body: { items: [row(ID), row('old', { state: 'ended', endedAt: '2026-12-30T06:00:00.000Z' })], judge: JUDGE } };
    fireEvent.change(screen.getByLabelText('기간'), { target: { value: '1' } });
    expect(await screen.findByText('조건에 맞는 이상이 없습니다')).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('네임스페이스').value).toBe('batch');
    fireEvent.change(screen.getByLabelText('네임스페이스'), { target: { value: '' } });
    expect(rows()).toHaveLength(1);
  });

  it('sorts by a column', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    fireEvent.click(screen.getByTestId('sort-header-targets'));
    expect(screen.getAllByTestId('incident-row').map((_, i) => cells(i)[1])).toEqual(['shop/old', 'shop/cart, shop/redis', 'batch/export']);
    fireEvent.click(screen.getByTestId('sort-header-state'));
    expect(screen.getAllByTestId('incident-row').map((_, i) => cells(i)[0]!.slice(0, 2))).toEqual(['종료', '멈춤', '진행']);
  });

  it('never looks empty when it could not be read', async () => {
    list = { status: 500, body: { error: 'internal error' } };
    open();
    expect(await screen.findByText('이상 이력을 읽지 못했습니다')).toBeTruthy();
    expect(screen.queryByText('이 기간에 기록된 이상이 없습니다')).toBeNull();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['진행 중', '멈춤', '종료', '전체']);
  });

  it('says that nothing was recorded, and that nothing was judged yet', async () => {
    list = { status: 200, body: { items: [], judge: JUDGE } };
    open();
    expect(await screen.findByText('이 기간에 기록된 이상이 없습니다')).toBeTruthy();
    cleanup();
    list = { status: 200, body: { items: [], judge: { ...JUDGE, cycleTs: null } } };
    open();
    expect(await screen.findByText('아직 판정한 데이터가 없습니다')).toBeTruthy();
    expect(screen.queryByText('이 기간에 기록된 이상이 없습니다')).toBeNull();
    expect(screen.queryByTestId('incidents-judge')).toBeNull();
  });

  it('shows how current it is and whether messages are sent', async () => {
    open();
    const note = await screen.findByTestId('incidents-judge');
    expect(note.textContent).toBe('2026-12-31 15:05까지 수집한 데이터로 판정했습니다. 시각은 한국 시간입니다.');
    cleanup();
    list = { status: 200, body: { items: ROWS, judge: { ...JUDGE, cycleTs: '2026-12-31T05:30:00.000Z', sending: false } } };
    open();
    const late = await screen.findByTestId('incidents-judge');
    expect(late.textContent).toContain('판정 지연');
    expect(late.textContent).toContain('메시지 보내기가 꺼져 있습니다.');
  });

  it('reads in English', async () => {
    open('en');
    await screen.findAllByTestId('incident-row');
    expect(cells(0)).toEqual(['Active', 'shop/cart, shop/redis', 'Retransmissions', '2026-12-31 13:05', '2026-12-31 15:00', '2', 'None']);
  });
});

describe('the panel', () => {
  it('opens with the row, has its own address and gives the focus back', async () => {
    const back = vi.spyOn(window.history, 'back');
    open();
    await screen.findAllByTestId('incident-row');
    const button = within(screen.getAllByTestId('incident-row')[0]).getByRole('button', { name: 'shop/cart, shop/redis' });
    button.focus();
    fireEvent.click(button);
    expect(window.location.search).toBe(`?id=${ID}`);
    expect((await panel()).getByRole('heading', { level: 2 }).textContent).toBe('shop/cart 외 1곳');
    await waitFor(() => expect(asked).toContain(`/api/incidents/${ID}`));
    expect(document.activeElement).toBe(screen.getByLabelText('상세 패널 닫기'));
    // Another layer, such as the chat, took this one.
    const taken = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    taken.preventDefault();
    fireEvent(window, taken);
    expect(screen.queryByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The entry of the panel is not left behind.
    expect(back).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('');
    expect(document.activeElement).toBe(button);
  });

  it('closes with the back button', async () => {
    open();
    await screen.findAllByTestId('incident-row');
    fireEvent.click(screen.getAllByTestId('incident-row')[1]);
    expect(window.location.search).toBe('?id=b');
    await panel();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens from a link of a message and closes to the list', async () => {
    const back = vi.spyOn(window.history, 'back');
    await openPanel();
    fireEvent.click(screen.getByLabelText('상세 패널 닫기'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.href).toMatch(/\/incidents$/);
    // What is behind it is the mail or the chat.
    expect(back).not.toHaveBeenCalled();
  });

  it('says that an incident is not there and leads back to the list', async () => {
    one = { status: 404, body: { error: 'not found' } };
    window.history.replaceState(null, '', '/incidents?id=..%2Fx');
    open();
    const p = await panel();
    expect(await p.findByText('이 이상을 찾지 못했습니다. 마지막 변경에서 400일이 지난 이상은 지워집니다.')).toBeTruthy();
    expect(asked).toContain('/api/incidents/..%2Fx');
    fireEvent.click(p.getByRole('button', { name: '목록으로' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says that it could not be read', async () => {
    one = { status: 500, body: { error: 'internal error' } };
    window.history.replaceState(null, '', `/incidents?id=${ID}`);
    open();
    expect(await (await panel()).findByText('이상을 읽지 못했습니다')).toBeTruthy();
  });

  it('has the facts, the figures of the start and the analysis', async () => {
    await openPanel();
    const facts = screen.getByTestId('incident-facts').textContent!;
    for (const text of ['shop/cart, shop/redis', '재전송', '2026-12-31 13:05', '2026-12-31 15:00', '2번', '지난 7일 동안 3번째', '2026-12-31 13:36에 보냄', '없음']) expect(facts).toContain(text);
    // Not ended yet.
    expect(facts).not.toContain('—');
    const figures = screen.getByTestId('incident-figures').textContent!;
    expect(figures).toContain('재전송 152.0/GB, 기준 10.0/GB');
    expect(figures).toContain('재전송 1,230건, 타임아웃 4건, 전송량 8.1 GB, 5분 구간 12개 중 9개에서 발생');
    expect(figures).toContain('그 앞 1시간: 재전송 3건, 타임아웃 0건, 전송량 7 GB');
    expect(figures).toContain('shop/cart ↔ shop/redis');
    expect(figures).toContain('AZ 간, 포트 6379, AZ apne2-az1, apne2-az3');
    expect(screen.getByTestId('incident-analysis').textContent).toContain('재전송이 한 연결에 몰려 있습니다.');
  });

  it('leaves out what the figures do not have', async () => {
    const [connection] = base.figures!.connections;
    const figures = { ...base.figures!, connections: [{ ...connection, port: null, a: { ...connection.a, az: null }, b: { ...connection.b, az: null } }] };
    one = answer(detail({ figures }));
    await openPanel();
    expect(screen.getByTestId('incident-figures').textContent).toMatch(/AZ 간$/);
    cleanup();
    one = answer(detail({ figures: { ...figures, connections: [] } }));
    await openPanel();
    expect(screen.getByTestId('incident-figures').textContent).not.toContain('이벤트가 많은 연결');
  });

  it('has the analysis in the language of the page', async () => {
    await openPanel(ID, 'en');
    expect(screen.getByTestId('incident-analysis').textContent).toContain('One connection has the retransmissions.');
  });

  it.each([
    ['short', '문제가 이어진 시간이 짧아 기록만 했습니다'], ['spike', '급증만 있어 기록만 했습니다'], ['known', '알고 있는 문제로 표시되어 보내지 않았습니다'],
    ['before', '메시지 보내기를 켜기 전에 시작되어 보내지 않았습니다'], ['off', '메시지 보내기가 꺼져 있어 보내지 않았습니다'], ['limit', '하루에 보내는 메시지 20건을 넘어 보내지 않았습니다'],
  ] as const)('says why nothing was sent: %s', async (held, text) => {
    one = answer(detail({ held, sentAt: null, analysis: null }));
    await openPanel();
    expect(screen.getByTestId('incident-facts').textContent).toContain(text);
    expect(screen.queryByTestId('incident-analysis')).toBeNull();
  });

  it('says that a message waits', async () => {
    one = answer(detail({ sentAt: null }));
    await openPanel();
    expect(screen.getByTestId('incident-facts').textContent).toContain('보내려고 기다리는 중입니다');
  });

  it('asks the chat about the targets', async () => {
    const heard: ChatAsk[] = [];
    const hear = (e: Event) => heard.push((e as CustomEvent<ChatAsk>).detail);
    window.addEventListener(CHAT_ASK_EVENT, hear);
    const p = await openPanel();
    fireEvent.click(p.getByRole('button', { name: 'AI 분석' }));
    window.removeEventListener(CHAT_ASK_EVENT, hear);
    expect(heard[0]).toMatchObject({ send: true, hint: { kind: 'workload', focus: ['shop/cart', 'shop/redis'], view: { range: '1h' } } });
    expect(heard[0].question).toContain('2026-12-31 13:05');
  });

  it('leads to the cluster of the incident, also while another one is chosen', async () => {
    one = answer(detail({ targets: [target('shop/cart@green')] }));
    const href = async () => (await openPanel()).getByRole('link', { name: '토폴로지에서 보기' }).getAttribute('href');
    expect(await href()).toBe('/topology?focus=shop%2Fcart%40green');
    cleanup();
    sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ cluster: 'blue' }));
    expect(await href()).toBe('/topology?focus=shop%2Fcart%40green&cluster=green');
    sessionStorage.clear();
  });

  it('leads to the map, for an address to the search and for a monitor to the monitor', async () => {
    one = answer(detail({ targets: [target('shop/other', { told: false }), target('shop/cart')] }));
    const p = await openPanel();
    expect(p.getByRole('link', { name: '토폴로지에서 보기' }).getAttribute('href')).toBe('/topology?focus=shop%2Fcart');
    cleanup();
    one = answer(detail({ targets: [target('10.0.0.9', { kind: 'ip', namespace: null })] }));
    expect((await openPanel()).getByRole('link', { name: '검색에서 보기' }).getAttribute('href')).toBe('/search?q=10.0.0.9');
    cleanup();
    one = answer(detail({ scope: 'health', kinds: ['nhi'], figures: null, targets: [{ ...target('nfm-a'), key: 'monitor:nfm-a', kind: 'monitor', namespace: null }] }));
    const q = await openPanel();
    expect(q.getByRole('link', { name: '모니터에서 보기' }).getAttribute('href')).toBe('/monitors/nfm-a');
    expect(screen.queryByTestId('incident-figures')).toBeNull();
  });
});

describe('the timeline', () => {
  it('has the events in order, the stops and restarts of a day as one line, and a note as text', async () => {
    one = answer(detail({}, { events: [
      ...detail().events, event('stop', '2026-12-31T04:50:00.000Z'), event('restart', '2026-12-31T05:00:00.000Z'), event('stop', '2026-12-31T05:20:00.000Z'), event('restart', '2026-12-31T05:30:00.000Z'),
      event('note', '2026-12-31T05:40:00.000Z', { by: 'kim', text: '<b>노드</b> 교체\n확인 중' }),
    ] }));
    await openPanel();
    const lines = within(screen.getByTestId('incident-timeline')).getAllByRole('listitem').map((l) => l.textContent);
    expect(lines).toEqual(['2026-12-31 13:05시작: shop/cart, 재전송 152.0/GB', '2026-12-31멈춤 2번, 다시 시작 2번', '2026-12-31 14:40kim: <b>노드</b> 교체\n확인 중']);
    expect(screen.getByTestId('incident-timeline').querySelector('b')).toBeNull();
  });

  it('says which later events were sent', async () => {
    one = answer(detail({}, { events: [
      event('start', base.start, { delivery: 'sent', sentAt: '2026-12-31T04:36:10.000Z' }),
      event('worse', '2026-12-31T05:40:00.000Z', { targets: ['service:shop/cart'], kinds: ['retrans'], worse: { kind: 'retrans', value: 500, before: 152 }, rates: { retrans: { value: 500, bar: 10 } }, delivery: 'sent', sentAt: '2026-12-31T05:41:00.000Z' }),
      event('target', '2026-12-31T05:50:00.000Z', { targets: ['service:shop/redis'], kinds: ['retrans'], delivery: 'held', held: 'limit' }),
    ] }));
    await openPanel();
    const lines = within(screen.getByTestId('incident-timeline')).getAllByRole('listitem').map((l) => l.textContent);
    // The message about the start is among the facts.
    expect(lines[0]).not.toContain('보냄');
    expect(lines[1]).toContain('2026-12-31 14:41에 보냄');
    expect(lines[2]).toContain('하루에 보내는 메시지 20건을 넘어 보내지 않았습니다');
  });
});

describe('the actions', () => {
  const url = `/api/incidents/${ID}`;

  it('takes an incident, shows the answer and reads the list again', async () => {
    const p = await openPanel();
    expect([p.queryByRole('button', { name: '놓기' }), p.queryByRole('button', { name: '표시 없애기' })]).toEqual([null, null]);
    const before = asked.filter((u) => u.startsWith('/api/incidents?')).length;
    one = answer(detail({}, { owner: 'kim' }));
    const take = p.getByRole('button', { name: '맡기' });
    take.focus();
    fireEvent.click(take);
    // A second click while the first one is on its way does nothing.
    fireEvent.click(take);
    await p.findByRole('button', { name: '놓기' });
    expect(sent).toEqual([{ url, body: { action: 'take' } }]);
    expect(screen.getByTestId('incident-facts').textContent).toContain('kim');
    expect(document.activeElement?.textContent).toBe('내가 맡기');
    await waitFor(() => expect(asked.filter((u) => u.startsWith('/api/incidents?')).length).toBe(before + 1));
  });

  it('releases it', async () => {
    one = answer(detail({}, { owner: 'hong' }));
    written = { status: 200, body: detail() };
    const p = await openPanel();
    one = answer(detail());
    p.getByRole('button', { name: '놓기' }).focus();
    fireEvent.click(p.getByRole('button', { name: '놓기' }));
    await p.findByRole('button', { name: '맡기' });
    // Its button is gone, and the focus stays in the panel.
    expect(document.activeElement).toBe(p.getByLabelText('상세 패널 닫기'));
    expect(sent[0].body).toEqual({ action: 'release' });
  });

  it('writes a note and counts its length', async () => {
    const p = await openPanel();
    const field = p.getByLabelText<HTMLTextAreaElement>('메모');
    expect(field.maxLength).toBe(1000);
    const save = p.getByRole<HTMLButtonElement>('button', { name: '메모 남기기' });
    expect(save.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '  \n ' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '노드를 교체했습니다' } });
    expect(p.getByText('10/1,000')).toBeTruthy();
    // Escape in a field does not throw the text away.
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeTruthy();
    fireEvent.change(field, { target: { value: ' 노드를 교체했습니다\n' } });
    fireEvent.click(save);
    await waitFor(() => expect(sent).toEqual([{ url, body: { action: 'note', text: '노드를 교체했습니다' } }]));
    await waitFor(() => expect(field.value).toBe(''));
  });

  it('keeps the text and says so when a note could not be saved', async () => {
    written = { status: 500, body: { error: 'internal error' } };
    const p = await openPanel();
    const field = p.getByLabelText<HTMLTextAreaElement>('메모');
    fireEvent.change(field, { target: { value: '확인 중' } });
    fireEvent.click(p.getByRole('button', { name: '메모 남기기' }));
    const alert = await p.findByRole('alert');
    expect(alert.textContent).toBe('저장하지 못했습니다. 다시 시도해 주세요.');
    expect(field.form!.contains(alert)).toBe(true);
    expect(field.value).toBe('확인 중');
  });

  it.each([
    [{ status: 409, body: { error: 'conflict' } }, '다른 변경과 겹쳤습니다. 다시 시도해 주세요.'],
    [{ status: 401, body: { error: 'unauthorized' } }, '로그인이 끝났습니다. 화면을 새로 고쳐 다시 로그인해 주세요.'],
  ])('says what to do about %j', async (refused, text) => {
    written = refused;
    const p = await openPanel();
    fireEvent.click(p.getByRole('button', { name: '맡기' }));
    expect((await p.findByRole('alert')).textContent).toBe(text);
    // It works again, and then the sentence is gone.
    written = { status: 200, body: detail({}, { owner: 'kim' }) };
    one = answer(detail({}, { owner: 'kim' }));
    fireEvent.click(p.getByRole('button', { name: '맡기' }));
    await p.findByRole('button', { name: '놓기' });
    expect(p.queryByRole('alert')).toBeNull();
  });

  it('survives a request that never arrived', async () => {
    written = new TypeError('network');
    const p = await openPanel();
    fireEvent.click(p.getByRole('button', { name: '맡기' }));
    expect((await p.findByRole('alert')).textContent).toBe('저장하지 못했습니다. 다시 시도해 주세요.');
  });

  it('marks a known problem until the end of a day, seven days ahead unless another one is chosen', async () => {
    const known = [{ target: 'service:shop/cart', kind: 'retrans' as const, until: '2027-01-07T14:59:59.000Z', by: 'kim' }, { target: 'service:shop/redis', kind: 'retrans' as const, until: '2027-01-07T14:59:59.000Z', by: 'kim' }];
    written = { status: 200, body: detail({}, { known }) };
    const p = await openPanel();
    fireEvent.click(p.getByRole('button', { name: '알고 있는 문제로 표시' }));
    const day = p.getByLabelText<HTMLInputElement>('표시가 끝나는 날');
    expect([day.value, day.min, day.max]).toEqual(['2027-01-07', '2026-12-31', '2027-01-30']);
    one = answer(detail({}, { known }));
    fireEvent.click(p.getByRole('button', { name: '표시' }));
    await waitFor(() => expect(sent).toEqual([{ url, body: { action: 'known', until: '2027-01-07T14:59:59.000Z' } }]));
    expect(await p.findByText('2027-01-07 23:59까지 알고 있는 문제로 표시했습니다(kim).')).toBeTruthy();
    expect(p.queryByLabelText('표시가 끝나는 날')).toBeNull();
    expect(p.queryByRole('button', { name: '알고 있는 문제로 표시' })).toBeNull();
    written = { status: 200, body: detail() };
    one = answer(detail());
    fireEvent.click(p.getByRole('button', { name: '표시 없애기' }));
    await p.findByRole('button', { name: '알고 있는 문제로 표시' });
    expect(sent[1].body).toEqual({ action: 'unknown' });
  });

  it('never asks for more than thirty days, and can be left', async () => {
    const p = await openPanel();
    fireEvent.click(p.getByRole('button', { name: '알고 있는 문제로 표시' }));
    fireEvent.click(p.getByRole('button', { name: '취소' }));
    expect(p.queryByLabelText('표시가 끝나는 날')).toBeNull();
    fireEvent.click(p.getByRole('button', { name: '알고 있는 문제로 표시' }));
    fireEvent.change(p.getByLabelText('표시가 끝나는 날'), { target: { value: '2027-01-30' } });
    fireEvent.click(p.getByRole('button', { name: '표시' }));
    await waitFor(() => expect(sent[0]?.body).toEqual({ action: 'known', until: '2027-01-30T06:10:00.000Z' }));
  });

  it('says when a mark covers only a part, and offers to mark the rest', async () => {
    // One of them holds longer; the sentence names the day from which messages can come again.
    const mark = (kind: 'retrans' | 'timeout', until: string) => ({ target: 'service:shop/cart', kind, until, by: 'kim' });
    one = answer(detail({ kinds: ['retrans', 'timeout'] }, { known: [mark('timeout', '2027-01-09T14:59:59.000Z'), mark('retrans', '2027-01-07T14:59:59.000Z')] }));
    const p = await openPanel();
    expect(p.getByText('일부 대상이나 종류만 2027-01-07 23:59까지 알고 있는 문제로 표시했습니다(kim).')).toBeTruthy();
    expect(p.getByRole('button', { name: '알고 있는 문제로 표시' })).toBeTruthy();
    expect(p.getByRole('button', { name: '표시 없애기' })).toBeTruthy();
  });

  it('lets a newer answer take over', async () => {
    const p = await openPanel();
    one = answer(detail({}, { owner: 'lee' }));
    fireEvent.click(p.getByRole('button', { name: '맡기' }));
    await waitFor(() => expect(screen.getByTestId('incident-facts').textContent).toContain('lee'));
  });

  it('shows the answer of the write at once, not only when everything is read again', async () => {
    const p = await openPanel();
    one = new Promise<never>(() => {});
    fireEvent.click(p.getByRole('button', { name: '맡기' }));
    await p.findByRole('button', { name: '놓기' });
    expect(screen.getByTestId('incident-facts').textContent).toContain('kim');
  });
});
