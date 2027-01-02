// A source that could not be read must not look like "nothing there".
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import AlertsPage from './page';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';

let data: Record<string, unknown>;
const asked: (string | null)[] = [];
vi.mock('@/lib/use-polling', () => ({
  usePolling: (url: string | null) => {
    asked.push(url);
    return { data, error: null, loading: false };
  },
}));

afterEach(() => {
  cleanup();
  asked.length = 0;
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const renderPage = (over: Record<string, unknown>) => {
  data = { alarms: [], events: [], targets: [], observed: true, compared: true, notCompared: [], silent: [], hidden: 0, unavailable: [], ...over };
  render(<LanguageProvider><AlertsPage /></LanguageProvider>);
  return {
    alarms: screen.getByTestId('alerts-alarms').textContent!,
    events: screen.getByTestId('alerts-events').textContent!,
    targets: screen.getByTestId('alerts-targets').textContent!,
  };
};

it('says that alarms and metrics could not be read instead of listing none', () => {
  const { alarms, events } = renderPage({ unavailable: ['alarms', 'metrics'] });
  expect(alarms).toContain('CloudWatch 경보를 확인하지 못했습니다');
  expect(alarms).not.toContain('경보가 없습니다');
  expect(events).toContain('CloudWatch 지표를 확인하지 못했습니다');
  expect(events).not.toContain('이 기간에 이벤트가 없습니다');
});

it('keeps what was read and still says that the list may be short', () => {
  renderPage({
    unavailable: ['alarms', 'metrics'],
    alarms: [{ name: 'high-retrans', stateValue: 'ALARM' }],
    events: [{ id: 'e', kind: 'collection', severity: 'warn', title: 'alerts.event.collection',
      measured: { key: 'alerts.detail.collectionFailed', params: { n: 2, total: 10 } }, ts: '2026-12-30T12:00:00Z', href: '/agents' }],
  });
  const alarms = screen.getByTestId('alerts-alarms');
  expect(within(alarms).getByText('high-retrans')).toBeTruthy();
  expect(alarms.textContent).toContain('CloudWatch 경보를 확인하지 못했습니다');
  const events = screen.getByTestId('alerts-events');
  expect(within(events).getByText('수집 실패')).toBeTruthy();
  expect(within(events).getByText('조회 10건 중 2건 실패')).toBeTruthy();
  expect(events.textContent).toContain('CloudWatch 지표를 확인하지 못했습니다');
});

it('lists none only when everything was read', () => {
  const { alarms, events, targets } = renderPage({});
  expect(alarms).toContain('경보가 없습니다');
  expect(events).toContain('이 기간에 이벤트가 없습니다');
  expect(targets).toContain('확인할 대상이 없습니다');
});

const NONE = '확인할 대상이 없습니다';

it('does not say that there is no target when changes could not be looked for', () => {
  const { targets } = renderPage({ compared: false });
  expect(targets).toContain('최근 2시간의 데이터가 부족해 증감은 비교하지 않았습니다');
  expect(targets).not.toContain(NONE);
});

it('does not say so without data of the last hour', () => {
  const { targets } = renderPage({ observed: false });
  expect(targets).toContain('확인하지 못했습니다');
  expect(targets).not.toContain(NONE);
});

it('names the clusters that were not compared, above the targets', () => {
  const { targets } = renderPage({ notCompared: ['green'] });
  expect(targets).toContain('증감을 비교하지 않은 클러스터: green');
});

it('names the clusters without data, next to those that were not compared', () => {
  const { targets } = renderPage({ notCompared: ['green'], silent: ['blue', 'red'] });
  expect(targets).toContain('증감을 비교하지 않은 클러스터: green');
  expect(targets).toContain('확인하지 못한 클러스터: blue, red');
  expect(targets).not.toContain(NONE);
  // The composite conditions compare too, so their list is not complete either.
  const composite = screen.getByTestId('alerts-composite').textContent!;
  expect(composite).toContain('증감을 비교하지 않은 클러스터: green');
  expect(composite).toContain('확인하지 못한 클러스터: blue, red');
  expect(composite).not.toContain('복합 조건에 해당하는 대상이 없습니다');
});

it('counts the targets of other clusters that the choice hides', () => {
  const { targets } = renderPage({ hidden: 3 });
  expect(targets).toContain(NONE);
  expect(targets).toContain('필터 때문에 표시하지 않은 항목 3건');
});

const signal = { kind: 'retrans', metric: 'RETRANSMISSIONS', severity: 'critical', value: 2500, baseline: 10, changePct: null, events: 5, bytes: 1.9e6 };
const target = (name: string, over: Record<string, unknown> = {}) => ({
  key: `service:${name}`, name, kind: 'service', namespace: 'shop', severity: 'critical', magnitude: 9, signals: [signal], ...over });

it('has one row per target with all its signals, what they are made of, and the way to it', () => {
  renderPage({ targets: [
    target('shop/cart@blue', { clusters: ['blue'], signals: [signal, { ...signal, kind: 'timeout', metric: 'TIMEOUTS', severity: 'warn', value: 9, baseline: 5, events: 9, bytes: 1e9 }] }),
    target('i-0aa', { key: 'instance:i-0aa', kind: 'instance', namespace: null, severity: 'warn', clusters: ['green'] }),
  ] });
  const list = within(screen.getByTestId('alerts-targets'));
  expect(list.getByRole('region', { name: 'blue' })).toBeTruthy();
  const row = list.getByText('shop/cart').closest('li')!;
  expect(row.textContent).toContain('재전송 2,500.0/GB');
  expect(row.textContent).toContain('1.9 MB에 5건');
  expect(row.textContent).toContain('1 GB에 9건');
  expect(within(row).getByRole('link').getAttribute('href')).toBe('/topology?focus=shop%2Fcart%40blue');
  const server = list.getByText('i-0aa').closest('li')!;
  expect(within(server).getByRole('link').getAttribute('href')).toBe('/search?q=i-0aa');
});

it('lists the targets with a composite signal as composite conditions', () => {
  renderPage({ targets: [target('shop/cart', { signals: [signal, { kind: 'composite', metric: null, severity: 'warn', value: 22, baseline: 20, changePct: -60 }] })] });
  const list = within(screen.getByTestId('alerts-composite'));
  expect(list.getByText('shop/cart')).toBeTruthy();
  expect(list.getByText('재전송 22.0/GB')).toBeTruthy();
  expect(list.getByText('전송량 60% 감소')).toBeTruthy();
});

const alarm = (name: string, stateValue: string) => ({ name, stateValue });
const event = (id: string, severity: string) => ({
  id, kind: 'nhi', severity, title: 'alerts.event.nhi', label: id, href: '/monitors/x', ts: '2026-12-30T12:00:00Z',
});
const rowOf = (text: string) => screen.getByText(text).closest('li')!;
/** A mark with an icon is a pill (StatusMark), a plain word has none. */
const pills = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLElement>('.rounded-full')].map((e) => [e.textContent, e.querySelectorAll('svg.lucide-triangle-alert, svg.lucide-octagon-alert').length]);

it('names the severity of an event once, as a pill only for a problem', () => {
  renderPage({ events: [event('a', 'critical'), event('b', 'warn'), event('c', 'info')] });
  expect(pills(rowOf('a'))).toEqual([['위험', 1]]);
  expect(pills(rowOf('b'))).toEqual([['주의', 1]]);
  expect(pills(rowOf('c'))).toEqual([]);
  expect(rowOf('c').textContent).toContain('정보');
  expect(rowOf('a').textContent!.split('위험')).toHaveLength(2);
});

it('marks only an alarm that went off', () => {
  renderPage({ alarms: [alarm('high', 'ALARM'), alarm('calm', 'OK'), alarm('new', 'INSUFFICIENT_DATA')] });
  expect(pills(rowOf('high'))).toEqual([['경보 발생', 1]]);
  expect(pills(rowOf('calm'))).toEqual([]);
  expect(rowOf('calm').textContent).toContain('정상');
  expect(rowOf('new').textContent).toContain('데이터 부족');
});

it('sends the alarm, monitor or target to its own analysis and leaves normal states alone', () => {
  renderPage({ alarms: [alarm('high', 'ALARM'), alarm('ok', 'OK')], events: [event('monitorA', 'critical')], targets: [target('shop/api')] });
  const calls: ChatAsk[] = [];
  const listen = (e: Event) => calls.push((e as CustomEvent<ChatAsk>).detail);
  window.addEventListener(CHAT_ASK_EVENT, listen);
  try {
    for (const [subject, label] of [['high', '경보 발생'], ['monitorA', '위험'], ['shop/api', '위험']]) {
      fireEvent.click(within(rowOf(subject)).getByText(label));
    }
    fireEvent.click(within(rowOf('ok')).getByText('정상'));
    fireEvent.click(screen.getByText('ok'));
    fireEvent.click(screen.getByText('monitorA'));
  } finally { window.removeEventListener(CHAT_ASK_EVENT, listen); }
  expect(calls).toHaveLength(4);
  expect(calls[3]).toEqual(calls[1]);
  expect(calls.slice(0, 3).map((c) => [c.send, c.hint?.kind])).toEqual([[true, 'attention'], [true, 'collection'], [true, 'workload']]);
  expect(calls[1].hint?.focus).toEqual(['monitorA']);
  expect(calls[2].question).toContain('shop/api');
});

it('asks for the events of one cluster, and says that the alarms are those of all', () => {
  data = { alarms: [], events: [], targets: [], observed: true, compared: true, notCompared: [], unavailable: [] };
  const note = 'CloudWatch 경보와 수집 이벤트는 클러스터를 선택해도 모두 표시합니다';
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><AlertsPage /></ClusterProvider></LanguageProvider>);
  expect(new Set(asked)).toEqual(new Set([null, '/api/alerts?retrans=10&timeout=5&sigma=3']));
  expect(screen.queryByText(note)).toBeNull();
  fireEvent.change(screen.getByLabelText('클러스터'), { target: { value: 'blue' } });
  expect(asked.at(-1)).toBe('/api/alerts?retrans=10&timeout=5&sigma=3&cluster=blue');
  expect(screen.getByText(note)).toBeTruthy();
});
