// A source that could not be read must not look like "nothing there".
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import AlertsPage from './page';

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
  data = { alarms: [], events: [], composite: [], compared: true, unavailable: [], ...over };
  render(<LanguageProvider><AlertsPage /></LanguageProvider>);
  return {
    alarms: screen.getByTestId('alerts-alarms').textContent!,
    events: screen.getByTestId('alerts-events').textContent!,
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
    events: [{ id: 'e', kind: 'breach', severity: 'warn', title: 'alerts.event.breach', label: 'shop/cart',
      measured: { key: 'alerts.detail.breach', params: { retrans: '15.3/GB', timeout: '0.5/GB' } }, ts: '2026-12-30T12:00:00Z' }],
  });
  const alarms = screen.getByTestId('alerts-alarms');
  expect(within(alarms).getByText('high-retrans')).toBeTruthy();
  expect(alarms.textContent).toContain('CloudWatch 경보를 확인하지 못했습니다');
  const events = screen.getByTestId('alerts-events');
  expect(within(events).getByText('shop/cart')).toBeTruthy();
  expect(within(events).getByText('재전송 15.3/GB, 타임아웃 0.5/GB')).toBeTruthy();
  expect(events.textContent).toContain('CloudWatch 지표를 확인하지 못했습니다');
});

it('lists none only when everything was read', () => {
  const { alarms, events } = renderPage({});
  expect(alarms).toContain('경보가 없습니다');
  expect(events).toContain('이 기간에 이벤트가 없습니다');
});

it('does not say that there are no events when spikes could not be looked for', () => {
  const { events } = renderPage({ compared: false });
  expect(events).toContain('비교할 데이터가 부족합니다');
  expect(events).not.toContain('이 기간에 이벤트가 없습니다');
});

it('says both when the metrics are missing and nothing could be compared', () => {
  const { events } = renderPage({ compared: false, unavailable: ['metrics'] });
  expect(events).toContain('CloudWatch 지표를 확인하지 못했습니다');
  expect(events).toContain('비교할 데이터가 부족합니다');
});

const alarm = (name: string, stateValue: string) => ({ name, stateValue });
const event = (id: string, severity: string) => ({
  id, kind: 'breach', severity, title: 'alerts.event.breach', label: id, ts: '2026-12-30T12:00:00Z',
});
const rowOf = (text: string) => screen.getByText(text).closest('li')!;
/** A mark with an icon is a pill (StatusMark), a plain word has none. */
const pills = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLElement>('.rounded-full')].map((e) => [e.textContent, e.querySelectorAll('svg').length]);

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

it('asks for the events of one cluster, and says that the alarms are those of all', () => {
  data = { alarms: [], events: [], composite: [], compared: true, unavailable: [] };
  const note = 'CloudWatch 경보와 수집 이벤트는 클러스터를 선택해도 모두 표시합니다';
  render(<LanguageProvider><ClusterProvider clusters={['blue', 'green']}><AlertsPage /></ClusterProvider></LanguageProvider>);
  expect(new Set(asked)).toEqual(new Set([null, '/api/alerts']));
  expect(screen.queryByText(note)).toBeNull();
  fireEvent.change(screen.getByLabelText('클러스터'), { target: { value: 'blue' } });
  expect(asked.at(-1)).toBe('/api/alerts?cluster=blue');
  expect(screen.getByText(note)).toBeTruthy();
});
