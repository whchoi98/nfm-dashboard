import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import { latencyLens } from '@/lib/analytics/latency';
import LatencyTab from './LatencyTab';

type Poll = { data: unknown; error: string | null; loading: boolean };
let polls: Record<string, Poll>;
const asked: string[] = [];
vi.mock('@/lib/use-polling', () => ({ usePolling: (url: string) => {
  asked.push(url);
  return polls[url.split('?')[0]];
} }));

const LENS = '/api/analytics/latency';
const MONITORS = '/api/analytics/latency/monitors';
const ok = (data: unknown): Poll => ({ data, error: null, loading: false });
const monitor = (name: string, p95: number) => ({ name, min: 210, p50: 640, p95, points: [{ t: '2026-12-30T12:00:00.000Z', v: p95 }] });
const rtt = (value: number) => ({ metric: 'ROUND_TRIP_TIME', value, bucket: '2026-12-30T12:00:00Z', category: 'INTRA_AZ', monitor: 'm', edgeHash: 'e',
  a: { podName: 'web-1', podNamespace: 'shop' }, b: { podName: 'api-1', podNamespace: 'shop' } });

const show = (over: Record<string, Poll> = {}, lang: Lang = 'ko') => {
  polls = { [LENS]: ok(latencyLens([])), [MONITORS]: ok({ hourly: false, monitors: [monitor('nfm-two', 5200), monitor('nfm-one', 1500)] }), ...over };
  render(<LanguageProvider initialLang={lang}><LatencyTab filters={{ ...DEFAULT_FILTERS, range: '3h', namespace: 'shop' }} /></LanguageProvider>);
};
const text = (id: string) => screen.getByTestId(id).textContent!;

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('latency tab', () => {
  it('shows the RTT of every monitor for the range, and one sentence instead of empty widgets', () => {
    show();
    expect(asked).toEqual([`${LENS}?buckets=36&namespace=shop`, `${MONITORS}?buckets=36`]);
    const rows = within(screen.getByTestId('latency-monitors')).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows).toEqual(['nfm-two210 µs640 µs5.2 ms', 'nfm-one210 µs640 µs1.5 ms']);
    expect(text('widget-latency-monitors')).toContain('5분 평균');
    expect(text('widget-latency-monitors')).toContain('네임스페이스와 범주 필터는 적용되지 않습니다');
    expect(text('widget-latency-paths')).toContain('경로별 RTT 측정값이 없습니다');
    expect(screen.queryByTestId('widget-latency-summary')).toBeNull();
    expect(screen.queryByTestId('widget-latency-heatmap')).toBeNull();
  });

  it('says when the values are averages of an hour', () => {
    show({ [MONITORS]: ok({ hourly: true, monitors: [monitor('nfm-one', 1500)] }) }, 'en');
    expect(text('widget-latency-monitors')).toContain('Hourly average');
  });

  it('shows the analysis by path when there are values', () => {
    show({ [LENS]: ok(latencyLens([rtt(800)] as never)) });
    expect(screen.queryByTestId('widget-latency-paths')).toBeNull();
    expect(text('stat-latency-p50')).toContain('800 µs');
    expect(screen.getByTestId('widget-latency-heatmap')).toBeTruthy();
  });

  it('tells an error of one source apart from the other', () => {
    show({ [MONITORS]: { data: null, error: 'HTTP 500', loading: false } });
    expect(text('widget-latency-monitors')).toContain('오류가 발생했습니다');
    expect(text('widget-latency-paths')).toContain('경로별 RTT 측정값이 없습니다');
    cleanup();
    show({ [LENS]: { data: null, error: 'HTTP 500', loading: false } });
    expect(text('widget-latency-paths')).toContain('오류가 발생했습니다');
  });

  it('says when no monitor has a value', () => {
    show({ [MONITORS]: ok({ hourly: false, monitors: [] }) });
    expect(text('widget-latency-monitors')).toContain('이 기간에는 왕복 시간(RTT) 샘플이 없습니다');
  });
});
