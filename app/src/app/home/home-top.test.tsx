// The upper half of the operations home: role tabs, the attention list and the KPI row.
// The real hooks run; only fetch and the router are replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { AttentionItem, AttentionSignal } from '@/lib/analytics/attention';
import { formatDateTime } from '@/lib/format';
import { requestRefresh } from '@/lib/refresh-bus';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';
import HomePage from '../page';

// Like Next, the params follow the address bar: after our own writes and on back/forward.
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (cb: () => void) => {
    window.addEventListener('popstate', cb);
    return () => window.removeEventListener('popstate', cb);
  };
  return {
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});

const signal = (over: Partial<AttentionSignal> = {}): AttentionSignal => ({
  kind: 'retrans', metric: 'RETRANSMISSIONS', severity: 'warn',
  value: 12.3, baseline: 10, changePct: null, ...over,
});
const item = (name: string, over: Partial<AttentionItem> = {}): AttentionItem => ({
  key: `service:${name}`, name, kind: 'service', namespace: name.split('/')[0],
  severity: 'warn', magnitude: 1, signals: [signal()], ...over,
});
const cart = item('shop/cart', {
  severity: 'critical', magnitude: 9,
  signals: [
    signal({ severity: 'critical' }),
    signal({ kind: 'spike', metric: 'DATA_TRANSFERRED', value: 3e9, baseline: 1e9, changePct: 200 }),
  ],
});

const kpi = (value: number | null) => ({ value, deltaPct: null, spark: [] as number[] });
const kpis = (buckets: number, over: Record<string, unknown> = {}) => ({
  kpis: {
    dataTransferred: kpi(5e9), retransmissions: kpi(20_000), timeouts: kpi(6), rtt: kpi(900),
  },
  rttP50: null, rttP95: null, nhi: 0, buckets, traffic: [], status: null, coverage: null,
  metricsAvailable: true, ...over,
});
/** What /api/attention answers for two complete hours. */
const attention = (items: AttentionItem[]) => ({ items, observed: true, compared: true });
const stats = (failed: number) => ({ started: 8, succeeded: 8 - failed, failed, throttled: 0, rows: 0 });
const infraHome = (buckets: number) => ({
  view: 'infra', buckets, errorRates: [], monthlyUsd: 12, billedRatio: 0.5,
  instances: { rows: [], excludedShare: 0 }, billed: [],
  az: { cells: [], sameAzShare: null, unknownShare: null },
});
type Reply = unknown | ((url: string) => unknown);
let replies: Record<string, Reply>;
const failed = () => Response.json({ error: 'boom' }, { status: 500 });
const fetchMock = vi.fn(async (url: string) => {
  const path = url.split('?')[0];
  const reply = replies[path];
  const body = typeof reply === 'function' ? await reply(url) : reply;
  if (body === undefined) return failed();
  return body instanceof Response ? body : Response.json(body);
});
const requested = (path: string) =>
  fetchMock.mock.calls.map(([u]) => u).filter((u) => u.split('?')[0] === path);

const CYCLE = '2026-12-30T03:05:00Z';
const cycleTime = new Date(CYCLE).toLocaleTimeString([], {
  hour: '2-digit', minute: '2-digit', hour12: false,
});

beforeEach(() => {
  replies = {
    '/api/attention': attention([cart]),
    '/api/alerts': { alarms: [], events: [], unavailable: [] },
    '/api/kpis': (url: string) => kpis(Number(new URL(url, 'http://x').searchParams.get('buckets'))),
    '/api/status': { cycleTs: CYCLE, stats: null, ageSeconds: 60 },
    '/api/topology': { nodes: [{ namespace: 'shop' }, { namespace: 'pay' }] },
    '/api/home': (url: string) => {
      const q = new URL(url, 'http://x').searchParams;
      return q.get('view') === 'infra' ? infraHome(Number(q.get('buckets'))) : undefined;
    },
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.cookie = 'nfm-lang=; Max-Age=0; Path=/';
  window.history.replaceState(null, '', '/');
});

const renderHome = async (clusters: string[] = []) => {
  const result = render(<LanguageProvider><ClusterProvider clusters={clusters}><HomePage /></ClusterProvider></LanguageProvider>);
  await act(async () => {});
  return result;
};
const at = (url: string) => window.history.replaceState(null, '', url);
const card = () => screen.getByTestId('attention-card');
const rows = () => within(card()).queryAllByTestId('attention-row');
const row = (name: string) => rows().find((r) => r.textContent!.includes(name))!;
const tab = (name: string) => screen.getByRole('tab', { name });
const selectedTab = () => screen.getByRole('tab', { selected: true }).textContent;
const button = (within_: HTMLElement, name: string) =>
  within(within_).getByRole('button', { name });
const refresh = () => act(async () => requestRefresh());

describe('role tabs', () => {
  it('?view= wins over localStorage; an invalid value falls back to it, then to network', async () => {
    window.localStorage.setItem('nfm-view', 'kubernetes');
    at('/?view=infra');
    await renderHome();
    expect(selectedTab()).toBe('인프라');
    cleanup();

    at('/?view=abc');
    await renderHome();
    expect(selectedTab()).toBe('쿠버네티스');
    cleanup();

    window.localStorage.setItem('nfm-view', 'nonsense');
    at('/');
    await renderHome();
    expect(selectedTab()).toBe('네트워크');
  });

  it('selecting a tab updates the URL and nfm-view and keeps the filter params', async () => {
    at('/?range=24h&namespace=shop');
    await renderHome();
    await act(async () => fireEvent.click(tab('인프라')));
    expect(selectedTab()).toBe('인프라');
    expect(window.localStorage.getItem('nfm-view')).toBe('infra');
    expect(window.location.search).toBe('?range=24h&namespace=shop&view=infra');
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tab('인프라').id);
    expect(within(panel).getByTestId('summary-card-cost').textContent).toContain('$12.00');
  });

  it('still switches when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    await renderHome();
    await act(async () => fireEvent.click(tab('쿠버네티스')));
    expect(selectedTab()).toBe('쿠버네티스');
  });

  it('keeps both choices in the URL when a filter follows the tab at once', async () => {
    await renderHome();
    await act(async () => {
      fireEvent.click(tab('인프라'));
      fireEvent.change(screen.getByLabelText('네임스페이스'), { target: { value: 'shop' } });
    });
    const q = new URLSearchParams(window.location.search);
    expect([q.get('view'), q.get('namespace')]).toEqual(['infra', 'shop']);
  });

  it('follows a changed ?view=, as after the back button', async () => {
    at('/?view=infra');
    await renderHome();
    await act(async () => {
      at('/?view=kubernetes');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(selectedTab()).toBe('쿠버네티스');
  });

  it('ArrowRight/ArrowLeft/Home/End move between tabs with a roving tabIndex', async () => {
    await renderHome();
    const press = async (key: string) =>
      act(async () => fireEvent.keyDown(document.activeElement!, { key }));
    tab('네트워크').focus();
    for (const [key, name] of [
      ['ArrowRight', '쿠버네티스'], ['ArrowRight', '인프라'], ['ArrowLeft', '쿠버네티스'],
      ['Home', '인프라'], ['End', '쿠버네티스'],
    ]) {
      await press(key);
      expect(selectedTab()).toBe(name);
      expect(document.activeElement).toBe(tab(name));
      expect(screen.getAllByRole('tab').map((el) => el.tabIndex)).toEqual(
        screen.getAllByRole('tab').map((el) => (el === tab(name) ? 0 : -1)),
      );
    }
  });
});

describe('attention list', () => {
  it('links the heading to all matching items without starting a second attention request', async () => {
    replies['/api/attention'] = attention([cart, item('shop/pay'), item('pay/api')]);
    at('/?namespace=shop');
    await renderHome();
    const header = within(screen.getByTestId('page-header'));
    const jump = header.getByRole('link', { name: '확인할 항목 2건' });
    expect(jump.getAttribute('href')).toBe('#attention');
    expect(document.getElementById('attention')).toBe(within(card()).getByRole('heading'));
    expect(requested('/api/attention')).toHaveLength(1);
    replies['/api/attention'] = attention([]);
    await refresh();
    expect(header.queryByRole('link')).toBeNull();
  });

  it('keeps focus in the open details when tabbing at either end', async () => {
    await renderHome();
    fireEvent.click(button(row('shop/cart'), '원인 보기'));
    const panel = screen.getByRole('dialog');
    const close = button(panel, '상세 패널 닫기');
    const last = within(panel).getAllByRole('link').at(-1)!;
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
  });

  it('shows 5 rows, expands in place with 모두 보기 and collapses again', async () => {
    replies['/api/attention'] = attention(Array.from({ length: 7 }, (_, i) => item(`shop/s${i}`)));
    await renderHome();
    expect(rows()).toHaveLength(5);
    const more = button(card(), '모두 보기');
    // In the header, where it costs no height: the KPIs below must stay in view.
    expect(more.parentElement!.textContent).toContain('최근 1시간과 직전 1시간, 전송량 10 MB 이상');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(rows()).toHaveLength(7);
    expect(more.textContent).toBe('접기');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(more);
    expect(rows()).toHaveLength(5);
  });

  it('states the compared period and shows severity as icon and word, and every signal', async () => {
    replies['/api/attention'] = attention([
        cart,
        item('shop/gone', {
          signals: [signal({ kind: 'missing', metric: 'DATA_TRANSFERRED', value: 0, baseline: 60e6, changePct: -100 })],
        }),
        item('shop/both', {
          signals: [signal({ kind: 'composite', metric: null, value: 4, baseline: 1, changePct: -60 })],
        }),
    ]);
    await renderHome();
    expect(within(card()).getByText('최근 1시간과 직전 1시간, 전송량 10 MB 이상, 재전송과 타임아웃은 5건 이상')).toBeTruthy();
    const critical = row('shop/cart');
    expect(critical.textContent).toContain('위험');
    expect(critical.textContent).toContain('재전송 12.3/GB, 기준 10.0/GB');
    expect(critical.textContent).toContain('급증 (데이터 전송량) 3 GB, 기준 1 GB, 직전 1시간 대비 +200%');
    expect(row('shop/gone').textContent).toContain('주의');
    expect(row('shop/gone').textContent).toContain('전송량이 관측되지 않음 0 B, 기준 60 MB, 직전 1시간 대비 -100%');
    expect(row('shop/both').textContent).toContain('복합 조건 (재전송) 4.0/GB, 기준 1.0/GB, 직전 1시간 대비 전송량 -60%');
    const shape = (r: HTMLElement) => r.querySelector('svg')!.innerHTML;
    expect(shape(critical)).not.toBe(shape(row('shop/gone')));
  });

  it('says since when a problem is an incident and who has it, with a link to it', async () => {
    replies['/api/attention'] = attention([cart, item('shop/pay'), item('shop/other')]);
    const incident = (id: string, owner: string | null, key: string) =>
      ({ id, owner, state: 'active', start: CYCLE, last: CYCLE, targets: [{ key }] });
    replies['/api/incidents'] = {
      items: [incident('i-1', 'kim@example.com', 'service:shop/cart'), incident('i-2', null, 'service:shop/pay')], judge: {},
    };
    await renderHome();
    expect(requested('/api/incidents')).toEqual(['/api/incidents?state=open']);
    const link = (name: string) => within(row(name)).queryByRole('link', { name: '이상 이력' });
    expect(link('shop/cart')!.getAttribute('href')).toBe('/incidents?id=i-1');
    expect(document.getElementById(link('shop/cart')!.getAttribute('aria-describedby')!)!.textContent).toBe('shop/cart');
    expect(row('shop/cart').textContent).toContain(`${formatDateTime(CYCLE, 'ko')}부터, 담당 kim@example.com`);
    expect(row('shop/pay').textContent).toContain(`${formatDateTime(CYCLE, 'ko')}부터, 담당 없음`);
    expect(link('shop/other')).toBeNull();
    expect(row('shop/other').textContent).not.toContain('담당');
  });

  it('is the same list without the incidents when they cannot be read', async () => {
    replies['/api/incidents'] = { items: [{ id: 'i-1', owner: null, state: 'active', start: CYCLE, last: CYCLE, targets: [{ key: cart.key }] }], judge: {} };
    await renderHome();
    expect(row('shop/cart').textContent).toContain('담당 없음');
    delete replies['/api/incidents'];
    await act(async () => requestRefresh());
    expect(row('shop/cart').textContent).not.toContain('담당');
    expect(within(row('shop/cart')).queryByRole('link', { name: '이상 이력' })).toBeNull();
    expect(card().textContent).not.toContain('못했습니다');
  });

  it('writes a rise of more than ten times as a factor with separators', async () => {
    replies['/api/attention'] = attention([item('shop/burst', {
      signals: [signal({ kind: 'spike', metric: 'DATA_TRANSFERRED', value: 171e6, baseline: 1e4, changePct: 1663372.8 })],
    })]);
    await renderHome();
    expect(row('shop/burst').textContent).toContain('직전 1시간 대비 16,635배');
  });

  it('원인 보기 opens the panel for a flow item; the network link has range=1h and Escape returns focus', async () => {
    replies['/api/attention'] = attention(
      [cart, item('i-0abc', { key: 'instance:i-0abc', kind: 'instance', namespace: null })]);
    await renderHome();
    const cause = button(row('shop/cart'), '원인 보기');
    cause.focus();
    fireEvent.click(cause);
    const panel = screen.getByRole('dialog', { name: 'shop/cart' });
    expect(panel.textContent).toContain('재전송');
    expect(panel.textContent).toContain('급증');
    expect(within(panel).queryByRole('button', { name: 'AI에 질문' })).toBeNull();
    const hrefs = () => within(screen.getByRole('dialog')).getAllByRole('link').map((a) => a.getAttribute('href'));
    // The topology page shows the latest snapshot, so a range would mean nothing there.
    expect(hrefs()).toEqual(['/topology?focus=shop%2Fcart', '/network?namespace=shop&category=all&range=1h']);
    expect(document.activeElement).toBe(button(panel, '상세 패널 닫기'));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(cause);

    fireEvent.click(button(row('i-0abc'), '원인 보기'));
    expect(hrefs()).toEqual(['/search?q=i-0abc']);
  });

  it('puts the panel above the mobile tab bar (z-50)', async () => {
    await renderHome();
    fireEvent.click(button(row('shop/cart'), '원인 보기'));
    const panel = screen.getByRole('dialog');
    expect(panel.className).toContain('z-[55]');
    expect(panel.previousElementSibling!.className).toContain('z-[55]');
  });

  it('leaves the panel open on an Escape another layer already handled', async () => {
    await renderHome();
    fireEvent.click(button(row('shop/cart'), '원인 보기'));
    const handled = (e: Event) => e.preventDefault();
    document.addEventListener('keydown', handled);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', handled);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('the panel follows the poll and, when its item is gone, focus goes to the heading', async () => {
    await renderHome();
    fireEvent.click(button(row('shop/cart'), '원인 보기'));
    replies['/api/attention'] = attention([{ ...cart, signals: [signal({ value: 77 })] }]);
    await refresh();
    expect(screen.getByRole('dialog').textContent).toContain('77.0/GB');

    replies['/api/attention'] = attention([]);
    await refresh();
    expect(screen.queryByRole('dialog')).toBeNull();
    const heading = screen.getByRole('heading', { name: '지금 확인할 것' });
    expect(document.activeElement).toBe(heading);
    expect(heading.tabIndex).toBe(-1);
  });

  it('원인 보기 is a link to /alerts for an alarm and to the monitor for a monitor', async () => {
    replies['/api/attention'] = attention([]);
    replies['/api/alerts'] = {
      alarms: [{ name: 'high-retrans', stateValue: 'ALARM' }],
      events: [{ kind: 'nhi', label: 'a b' }],
      unavailable: [],
    };
    await renderHome();
    const href = (name: string) =>
      within(row(name)).getByRole('link', { name: '원인 보기' }).getAttribute('href');
    expect(href('high-retrans')).toBe('/alerts');
    expect(href('a b')).toBe('/monitors/a%20b');
    expect(row('high-retrans').textContent).toContain('CloudWatch 경보 발생');
    expect(row('a b').textContent).toContain('모니터 상태 저하');
    expect(button(row('a b'), 'AI에 질문')).toBeTruthy();
  });

  it('starts one analysis per severity press, with the target, its signals and its own hour and cluster', async () => {
    replies['/api/attention'] = attention([cart, item('shop/billing', { clusters: ['blue'] })]);
    at('/?range=7d&category=INTER_AZ');
    await renderHome();
    const sent: ChatAsk[] = [];
    const listen = (e: Event) => sent.push((e as CustomEvent<ChatAsk>).detail);
    window.addEventListener(CHAT_ASK_EVENT, listen);
    try {
      fireEvent.click(within(row('shop/cart')).getByRole('button', { name: /위험.*AI/ }));
      fireEvent.click(within(row('shop/billing')).getByRole('button', { name: /주의.*AI/ }));
      fireEvent.click(within(row('shop/cart')).getByText(/재전송 12.3/));
    } finally { window.removeEventListener(CHAT_ASK_EVENT, listen); }
    expect(sent).toHaveLength(3);
    expect(sent[2]).toEqual(sent[0]);
    expect(sent[0].question).toMatch(/shop\/cart.*위험.*12.3.*10.0.*3 GB.*1 GB/);
    expect(sent[1]).toMatchObject({ send: true, hint: { kind: 'workload', focus: ['shop/billing'], deep: true, exact: true,
      view: { range: '1h', category: 'all', cluster: 'blue' } } });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('AI에 질문 asks with the name, every signal, value, baseline and compared period', async () => {
    replies['/api/alerts'] = {
      alarms: [{ name: 'high-retrans', stateValue: 'ALARM' }], events: [{ kind: 'nhi', label: 'a b' }], unavailable: [],
    };
    const asked: string[] = [];
    const hints: unknown[] = [];
    const listen = (e: Event) => {
      const { question, hint } = (e as CustomEvent<ChatAsk>).detail;
      asked.push(question);
      hints.push(hint);
    };
    window.addEventListener(CHAT_ASK_EVENT, listen);
    await renderHome();
    for (const name of ['shop/cart', 'high-retrans', 'a b']) fireEvent.click(button(row(name), 'AI에 질문'));
    window.removeEventListener(CHAT_ASK_EVENT, listen);
    expect(hints).toEqual([{ kind: 'workload', deep: true, focus: ['shop/cart'], view: { category: 'all' } }, { kind: 'attention', deep: true },
      { kind: 'collection', deep: true }]);
    expect(asked.slice(0, 1)).toEqual([
      'shop/cart에서 확인된 신호의 원인을 분석해 주세요. 신호: 재전송 12.3/GB, 기준 10.0/GB; '
      + '급증 (데이터 전송량) 3 GB, 기준 1 GB, 직전 1시간 대비 +200%. 비교 기간: 최근 1시간과 직전 1시간.',
    ]);
  });

  it('passes the thresholds and sigma of the settings', async () => {
    window.localStorage.setItem(
      'nfm-settings', JSON.stringify({ retransThreshold: 2, timeoutThreshold: 3, anomalySigma: 4 }),
    );
    await renderHome();
    expect(requested('/api/attention')).toEqual(['/api/attention?retrans=2&timeout=3&sigma=4']);
  });

  it('empty, stale and failed show three different messages; empty shows the collection time', async () => {
    replies['/api/attention'] = attention([]);
    await renderHome();
    expect(card().textContent).toContain('확인할 항목이 없습니다');
    expect(card().textContent).toContain(`수집 ${cycleTime}`);
    cleanup();

    replies['/api/status'] = { cycleTs: CYCLE, stats: null, ageSeconds: 3600 };
    replies['/api/attention'] = attention([cart]);
    await renderHome();
    expect(card().textContent).toContain('수집이 지연되어 확인하지 못했습니다');
    expect(card().textContent).not.toContain('확인할 항목이 없습니다');
    expect(rows()).toHaveLength(0);
    cleanup();

    replies['/api/status'] = { cycleTs: CYCLE, stats: null, ageSeconds: 60 };
    delete replies['/api/attention'];
    await renderHome();
    expect(within(card()).getByText('확인하지 못했습니다')).toBeTruthy();
    expect(card().textContent).not.toContain('확인할 항목이 없습니다');
  });

  it('keeps the last items under the failed notice when a later call fails', async () => {
    await renderHome();
    delete replies['/api/attention'];
    await refresh();
    expect(within(card()).getByText('확인하지 못했습니다')).toBeTruthy();
    expect(rows()).toHaveLength(1);
  });

  it('a status error is not read as fresh data', async () => {
    replies['/api/attention'] = attention([]);
    delete replies['/api/status'];
    await renderHome();
    expect(within(card()).getByText('확인하지 못했습니다')).toBeTruthy();
    expect(card().textContent).not.toContain('확인할 항목이 없습니다');
  });

  it('says when the alarms could not be checked, keeping the other items', async () => {
    delete replies['/api/alerts'];
    await renderHome();
    expect(card().textContent).toContain('CloudWatch 경보를 확인하지 못했습니다');
    expect(rows()).toHaveLength(1);
  });

  it('the hidden-items notice clears the namespace filter only', async () => {
    at('/?namespace=pay&range=24h');
    await renderHome();
    expect(rows()).toHaveLength(0);
    expect(card().textContent).toContain('필터 때문에 표시하지 않은 항목 1건');
    await act(async () => fireEvent.click(button(card(), '네임스페이스 필터 해제')));
    expect(rows()).toHaveLength(1);
    const q = new URLSearchParams(window.location.search);
    expect([q.get('namespace'), q.get('range')]).toEqual(['all', '24h']);
  });
});

describe('attention list: what was not checked', () => {
  const withStatus = (failed: number) =>
    ({ cycleTs: CYCLE, stats: stats(failed), ageSeconds: 60 });
  const empty = '확인할 항목이 없습니다';

  it('never says empty when every query of the last cycle failed, and keeps the items', async () => {
    replies['/api/attention'] = attention([]);
    replies['/api/status'] = withStatus(8);
    await renderHome();
    expect(within(card()).getByText('확인하지 못했습니다')).toBeTruthy();
    expect(card().textContent).not.toContain(empty);
    cleanup();

    replies['/api/attention'] = attention([cart]);
    await renderHome();
    expect(rows()).toHaveLength(1);
  });

  it('counts the failed queries', async () => {
    replies['/api/attention'] = attention([]);
    replies['/api/status'] = withStatus(3);
    await renderHome();
    expect(card().textContent).toContain('마지막 수집에서 쿼리 8건 중 3건이 실패해 일부를 확인하지 못했습니다');
    expect(card().textContent).not.toContain(empty);
  });

  it('says that changes were not compared', async () => {
    replies['/api/attention'] = { items: [], observed: true, compared: false };
    await renderHome();
    expect(card().textContent).toContain('최근 2시간의 데이터가 부족해 증감은 비교하지 않았습니다');
    expect(card().textContent).not.toContain(empty);
  });

  it('says that the alarms are still being checked beside the flow items', async () => {
    replies['/api/alerts'] = () => new Promise(() => {});
    await renderHome();
    expect(rows()).toHaveLength(1);
    expect(card().textContent).toContain('CloudWatch 경보를 확인하는 중입니다');
  });

  it('says that the category filter does not apply, only while one is set', async () => {
    const note = '범주 필터는 이 목록에 적용되지 않습니다';
    await renderHome();
    expect(card().textContent).not.toContain(note);
    await act(async () =>
      fireEvent.change(screen.getByLabelText('범주'), { target: { value: 'INTER_AZ' } }));
    expect(card().textContent).toContain(note);
    expect(rows()).toHaveLength(1);
  });
});

const tile = (id: string) => screen.getByTestId(id);

describe('KPI row', () => {
  it('has each testid once, the NHI badge and a status word for breaches', async () => {
    await renderHome();
    for (const id of ['kpi-dataTransferred', 'kpi-retransmissions', 'kpi-timeouts', 'kpi-rtt', 'nhi-badge']) {
      expect(screen.getAllByTestId(id)).toHaveLength(1);
    }
    expect(tile('nhi-badge').textContent).toBe('정상');
    // "Healthy" alone would read as a verdict on the critical tiles below it.
    expect(tile('nhi-badge').parentElement!.textContent).toBe('네트워크 상태 지표(NHI)정상');
    expect(tile('kpi-dataTransferred').textContent).toContain('5 GB');
    expect(tile('kpi-retransmissions').textContent).toContain('위험');
    expect(tile('kpi-timeouts').textContent).toContain('주의');
  });

  it.each([
    ['ko', '+510.2%선택한 기간의 앞 절반 대비'],
    ['en', '+510.2%vs. the first half of the range'],
  ] as const)('says in %s what a change compares with, and nothing where there is no change', async (lang, change) => {
    const base = kpis(12);
    replies['/api/kpis'] = {
      ...base,
      kpis: { ...base.kpis, retransmissions: { value: 1500, deltaPct: 510.2, spark: [1, 2, 9, 12] } },
    };
    window.localStorage.setItem('nfm-lang', lang);
    await renderHome();
    expect(tile('kpi-retransmissions').textContent).toContain(change);
    expect(tile('kpi-timeouts').textContent).not.toMatch(/절반|half/);
  });

  it('draws no trend line in a tile: the trends are the charts below', async () => {
    const base = kpis(12);
    replies['/api/kpis'] = {
      ...base,
      kpis: { ...base.kpis, dataTransferred: { value: 5e9, deltaPct: 1, spark: [1, 2, 3, 4] } },
    };
    await renderHome();
    expect(tile('kpi-row').querySelector('.ztd-root')).toBeNull();
  });

  it('follows the range and never shows the previous values as the new range', async () => {
    await renderHome();
    let release!: (body: unknown) => void;
    replies['/api/kpis'] = () => new Promise((r) => { release = r; });
    await act(async () =>
      fireEvent.change(screen.getByLabelText('기간'), { target: { value: '7d' } }));
    expect(requested('/api/kpis')).toEqual(['/api/kpis?buckets=12', '/api/kpis?buckets=2016']);
    expect(tile('kpi-dataTransferred').textContent).toContain('…');
    expect(tile('kpi-dataTransferred').textContent).not.toContain('5 GB');

    // 20 000 retransmissions are critical for one hour and ordinary for seven days.
    await act(async () => release(kpis(2016)));
    expect(tile('kpi-dataTransferred').textContent).toContain('5 GB');
    expect(tile('kpi-retransmissions').textContent).not.toContain('위험');
  });

  it('shows "—", not 0, and says that CloudWatch values are missing', async () => {
    replies['/api/kpis'] = kpis(12, {
      kpis: {
        dataTransferred: kpi(null), retransmissions: kpi(null), timeouts: kpi(0), rtt: kpi(null),
      },
      metricsAvailable: false,
    });
    await renderHome();
    for (const id of ['kpi-dataTransferred', 'kpi-retransmissions', 'kpi-rtt']) {
      expect(tile(id).textContent).toContain('—');
      // The transfer label names its 5-minute average.
      expect(tile(id).textContent!.replace('(5분 평균)', '')).not.toMatch(/\d/);
    }
    expect(tile('kpi-timeouts').textContent).toContain('0');
    expect(screen.getByText('일부 CloudWatch 값을 읽지 못했습니다')).toBeTruthy();
  });

  it('asks for no KPIs before the saved range is known', async () => {
    window.sessionStorage.setItem('nfm-analytics-filters', JSON.stringify({ range: '7d' }));
    await renderHome();
    expect(requested('/api/kpis')).toEqual(['/api/kpis?buckets=2016']);
  });

  it('names the transfer as a 5-minute average and its source, filtered or not', async () => {
    await renderHome();
    expect(tile('kpi-dataTransferred').textContent).toContain('데이터 전송량 (5분 평균)');
    const source = 'CloudWatch 전체 기준';
    expect(within(screen.getByTestId('kpi-row')).getByText(source)).toBeTruthy();
    expect(within(screen.getByTestId('widget-overview-traffic')).getByText(source)).toBeTruthy();
  });

  it('shows 전체 기준 when only a category is selected', async () => {
    await renderHome();
    await act(async () =>
      fireEvent.change(screen.getByLabelText('범주'), { target: { value: 'INTER_AZ' } }));
    expect(screen.getAllByText('전체 기준')).toHaveLength(4);
  });

  it('shows 전체 기준 only while a namespace or category is selected', async () => {
    await renderHome();
    expect(screen.queryByText('전체 기준')).toBeNull();
    await act(async () =>
      fireEvent.change(screen.getByLabelText('네임스페이스'), { target: { value: 'shop' } }));
    expect(within(tile('kpi-dataTransferred')).getByText('전체 기준')).toBeTruthy();
    expect(screen.getAllByText('전체 기준')).toHaveLength(4);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '필터 초기화' })));
    expect(screen.queryByText('전체 기준')).toBeNull();
  });
});

describe('independent failures and first collection', () => {
  it('retries failed data in place and removes the warning on success', async () => {
    delete replies['/api/kpis'];
    await renderHome();
    const kpiRow = tile('kpi-row');
    expect(kpiRow.textContent).toContain('CloudWatch 지표를 불러오지 못했습니다.');
    replies['/api/kpis'] = kpis(12);
    await act(async () => fireEvent.click(button(kpiRow, '다시 시도')));
    expect(tile('kpi-dataTransferred').textContent).toContain('5 GB');
    expect(within(kpiRow).queryByRole('button', { name: '다시 시도' })).toBeNull();
  });

  it('says collecting, not failed, when the attention call fails before the first cycle', async () => {
    replies['/api/status'] = { cycleTs: null, stats: null, ageSeconds: null };
    delete replies['/api/attention'];
    await renderHome();
    expect(within(card()).getByText('수집 중')).toBeTruthy();
    expect(card().textContent).not.toContain('확인하지 못했습니다');
    cleanup();

    replies['/api/status'] = { cycleTs: CYCLE, stats: null, ageSeconds: 60 };
    await renderHome();
    expect(within(card()).getByText('확인하지 못했습니다')).toBeTruthy();
    expect(card().textContent).not.toContain('수집 중');
  });

  it('a failing /api/kpis leaves the other cards rendered', async () => {
    delete replies['/api/kpis'];
    await renderHome();
    expect(rows()).toHaveLength(1);
    expect(screen.getByTestId('kpi-row').textContent).toContain('오류가 발생했습니다');
    expect(tile('kpi-dataTransferred').textContent).toContain('—');
    expect(screen.getByTestId('widget-overview-traffic').textContent).toContain('오류가 발생했습니다');
    expect(screen.getByTestId('rank-retrans-paths')).toBeTruthy();
  });

  it('a failing /api/attention leaves the KPI row rendered', async () => {
    delete replies['/api/attention'];
    await renderHome();
    expect(tile('kpi-dataTransferred').textContent).toContain('5 GB');
  });

  it('shows the collecting card, and no delay notice, only when nothing was ever collected', async () => {
    const hint = /에이전트 설치 후 약 20분/;
    await renderHome();
    expect(screen.queryByText(hint)).toBeNull();
    cleanup();
    delete replies['/api/status'];
    await renderHome();
    expect(screen.queryByText(hint)).toBeNull();
    cleanup();
    replies['/api/status'] = { cycleTs: null, stats: null, ageSeconds: null };
    await renderHome();
    await waitFor(() => expect(screen.getByText(hint)).toBeTruthy());
    expect(within(card()).getByText('수집 중')).toBeTruthy();
    expect(card().textContent).not.toContain('수집이 지연되어');
  });
});

describe('one of several clusters', () => {
  const TWO = ['blue', 'green'];
  const blue = item('shop/cart@blue', { clusters: ['blue'] });
  const green = item('pay/api@green', { clusters: ['green'] });
  const both = (over: object = {}) => ({ ...attention([blue, green]), notCompared: [], observedIn: TWO, ...over });
  const choose = (label: string, value: string) =>
    act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });

  beforeEach(() => { replies['/api/attention'] = both(); });

  it('is asked for by every request that can follow it', async () => {
    at('/?view=infra&cluster=blue');
    await renderHome(TWO);
    expect(requested('/api/kpis')).toEqual(['/api/kpis?buckets=12&cluster=blue']);
    expect(requested('/api/home')).toEqual(['/api/home?view=infra&buckets=12&cluster=blue']);
    expect(requested('/api/analytics/scorecard')).toEqual(['/api/analytics/scorecard?buckets=12&cluster=blue']);
    // The list is made for all clusters, so that its items are the incidents.
    expect(requested('/api/attention').every((u) => !u.includes('cluster'))).toBe(true);
    expect(within(screen.getByTestId('kpi-row')).getByText('CloudWatch, blue 클러스터 기준')).toBeTruthy();
    expect(within(screen.getByTestId('widget-overview-traffic')).getByText('CloudWatch, blue 클러스터 기준')).toBeTruthy();
    expect(within(screen.getByTestId('summary-card-monitors')).getByText('blue 클러스터, 최근 1시간')).toBeTruthy();
  });

  it('says of a KPI that it does not follow the namespace, but the cluster', async () => {
    at('/?cluster=blue&namespace=shop');
    await renderHome(TWO);
    expect(within(tile('kpi-dataTransferred')).getByText('클러스터 전체 기준')).toBeTruthy();
    expect(screen.queryByText('전체 기준')).toBeNull();
  });

  it('shows its items under their plain names and counts the others', async () => {
    await renderHome(TWO);
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('pay/api@green'), expect.stringContaining('shop/cart@blue')]);
    await choose('클러스터', 'blue');
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('shop/cart');
    expect(card().textContent).not.toContain('@');
    expect(card().textContent).toContain('필터 때문에 표시하지 않은 항목 1건');
    await act(async () => fireEvent.click(button(card(), '클러스터 필터 해제')));
    expect(rows()).toHaveLength(2);
    expect(new URLSearchParams(window.location.search).get('cluster')).toBe('all');
  });

  it('clears both filters when both are set', async () => {
    at('/?cluster=blue&namespace=pay');
    await renderHome(TWO);
    expect(rows()).toHaveLength(0);
    await act(async () => fireEvent.click(button(card(), '네임스페이스와 클러스터 필터 해제')));
    expect(rows()).toHaveLength(2);
  });

  it('never calls a cluster without data clear', async () => {
    replies['/api/attention'] = { ...attention([]), notCompared: [], observedIn: ['blue'] };
    at('/?cluster=green');
    await renderHome(TWO);
    expect(card().textContent).toContain('최근 1시간에 이 클러스터의 자료가 없어 확인하지 못했습니다');
    expect(card().textContent).not.toContain('확인할 항목이 없습니다');
    await choose('클러스터', 'all');
    expect(card().textContent).toContain('최근 1시간에 자료가 없어 확인하지 못한 클러스터: green');
    expect(card().textContent).not.toContain('확인할 항목이 없습니다');
    await choose('클러스터', 'blue');
    expect(card().textContent).toContain('확인할 항목이 없습니다');
  });

  it('names the clusters whose changes were not looked for', async () => {
    replies['/api/attention'] = both({ notCompared: ['green'] });
    await renderHome(TWO);
    expect(card().textContent).toContain('최근 2시간의 데이터가 부족해 증감을 비교하지 않은 클러스터: green');
    await choose('클러스터', 'green');
    expect(card().textContent).toContain('최근 2시간의 데이터가 부족해 증감은 비교하지 않았습니다');
    await choose('클러스터', 'blue');
    expect(card().textContent).not.toContain('비교하지 않');
  });

  it('names the clusters that the changes of the KPIs leave out', async () => {
    replies['/api/kpis'] = kpis(12, { notCompared: ['green', 'red'] });
    await renderHome(TWO);
    expect(screen.getByTestId('kpi-row').textContent).toContain('선택한 기간의 데이터가 부족해 증감에서 제외한 클러스터: green, red');
    cleanup();
    replies['/api/kpis'] = kpis(12);
    await renderHome(TWO);
    expect(screen.getByTestId('kpi-row').textContent).not.toContain('제외한 클러스터');
  });

  it('leads to the chosen cluster, and narrows nothing while all are shown', async () => {
    const hrefs = async () => {
      await act(async () => fireEvent.click(within(rows().find((r) => r.textContent!.includes('shop/cart'))!).getByRole('button', { name: '원인 보기' })));
      return within(screen.getByRole('dialog')).getAllByRole('link').map((a) => a.getAttribute('href'));
    };
    await renderHome(TWO);
    expect(await hrefs()).toEqual(['/topology?focus=shop%2Fcart%40blue', '/network?namespace=shop&category=all&range=1h']);
    cleanup();
    at('/?cluster=blue');
    await renderHome(TWO);
    expect(await hrefs()).toEqual(['/topology?focus=shop%2Fcart&cluster=blue', '/network?namespace=shop&category=all&range=1h&cluster=blue']);
  });

  it('keeps a cluster that is not configured any more, says so and leads out of it', async () => {
    at('/?cluster=old');
    await renderHome(['blue']);
    expect(screen.getByLabelText<HTMLSelectElement>('클러스터').selectedOptions[0].textContent).toBe('old (수집 설정에 없음)');
    expect(card().textContent).toContain('최근 1시간에 이 클러스터의 자료가 없어 확인하지 못했습니다');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '필터 초기화' })));
    expect(screen.queryByLabelText('클러스터')).toBeNull();
  });
});
