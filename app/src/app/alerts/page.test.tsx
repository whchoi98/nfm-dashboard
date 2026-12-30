// A source that could not be read must not look like "nothing there".
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import AlertsPage from './page';

let data: Record<string, unknown>;
vi.mock('@/lib/use-polling', () => ({
  usePolling: () => ({ data, error: null, loading: false }),
}));

afterEach(cleanup);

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
