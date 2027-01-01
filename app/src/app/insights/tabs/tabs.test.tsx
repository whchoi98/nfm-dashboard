// What the insight tabs show on given data: marks only for problems, a status once, no box in a box.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import { CATEGORY_ORDER } from '@/lib/chart-tokens';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import type { DependenciesLensResult } from '@/lib/analytics/dependencies';
import type { EfficiencyResult } from '@/lib/analytics/efficiency';
import type { ReliabilityLensResult, ReliabilityRow } from '@/lib/analytics/reliability';
import type { MonitorScore, ScorecardResult } from '@/lib/analytics/scorecard';
import type { DnsAggregate } from '@/lib/types';
import CostTab from './CostTab';
import DependenciesTab from './DependenciesTab';
import DnsTab from './DnsTab';
import EfficiencyTab from './EfficiencyTab';
import ReliabilityTab from './ReliabilityTab';
import ScorecardTab from './ScorecardTab';

let poll: { data: unknown; error: string | null; loading: boolean };
vi.mock('@/lib/use-polling', () => ({ usePolling: () => poll }));

const show = (
  Tab: React.ComponentType<{ filters: typeof DEFAULT_FILTERS }>, data: unknown, lang: Lang = 'ko', cluster = 'all', clusters: string[] = [],
) => {
  poll = { data, error: null, loading: data === null };
  return render(
    <LanguageProvider initialLang={lang}><ClusterProvider clusters={clusters}><Tab filters={{ ...DEFAULT_FILTERS, cluster }} /></ClusterProvider></LanguageProvider>,
  );
};
const text = (id: string) => screen.getByTestId(id).textContent!;
/** Pills of the status mark; a normal status is a plain word. */
const pills = (id: string) => [...screen.getByTestId(id).querySelectorAll('.rounded-full.text-ink')].map((e) => e.textContent);

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const breach = (label: string): ReliabilityRow =>
  ({ key: label, label, bytes: 304_600, retransmissions: 1, timeouts: 0, retransRate: 3283.4, timeoutRate: 0 });
const reliability = (over: Partial<ReliabilityLensResult> = {}): ReliabilityLensResult => ({
  hotspots: [], breaches: [breach('shop/cart')],
  nhi: { label: 'nhi', points: [{ t: '2026-12-30T03:00:00Z', v: 1 }, { t: '2026-12-30T03:05:00Z', v: 0 }] },
  nhiSwimlanes: [], scatter: [], correlation: { r: null, n: 0 }, ...over,
});

describe('reliability', () => {
  it('shows the network health once, with its chart, and not in the summary again', () => {
    show(ReliabilityTab, reliability());
    expect(text('widget-reliability-summary')).not.toMatch(/정상|상태 지표/);
    const health = screen.getAllByTestId('stat-reliability-nhi');
    expect(health.map((e) => e.textContent)).toEqual(['정상']);
    expect(screen.getByTestId('widget-reliability-nhi').contains(health[0])).toBe(true);
  });

  it('marks a degraded network, and says unknown when nothing was read', () => {
    show(ReliabilityTab, reliability({ nhi: { label: 'nhi', points: [{ t: '2026-12-30T03:05:00Z', v: 1 }] } }));
    expect(pills('widget-reliability-nhi')).toEqual(['저하']);
    cleanup();
    show(ReliabilityTab, reliability({ nhi: { label: 'nhi', points: [] } }));
    expect(text('stat-reliability-nhi')).toBe('알 수 없음');
    cleanup();
    // Not read yet is not unknown.
    show(ReliabilityTab, null);
    expect(screen.queryByTestId('stat-reliability-nhi')).toBeNull();
  });

  it('names the thresholds behind the number of breaches', () => {
    show(ReliabilityTab, reliability());
    expect(text('stat-reliability-breaches')).toContain('GB당 재전송 10, 타임아웃 5 초과이고 5건 이상');
    expect(pills('stat-reliability-breaches')).toEqual(['주의']);
    cleanup();
    show(ReliabilityTab, reliability({ breaches: [{ ...breach('shop/cart'), bytes: 1e9, retransmissions: 21 }] }));
    expect(pills('stat-reliability-breaches')).toEqual(['위험']);
    cleanup();
    show(ReliabilityTab, reliability({ breaches: [] }));
    expect(pills('stat-reliability-breaches')).toEqual([]);
    expect(text('stat-reliability-breaches')).toContain('정상');
  });

  it('keeps a number and its unit on one line in the breach table, and shows a missing name as a word', () => {
    show(ReliabilityTab, reliability({ breaches: [breach('unknown')] }));
    const cells = within(screen.getByTestId('widget-reliability-breaches')).getAllByRole('cell');
    expect(cells.map((c) => c.textContent)).toEqual(['알 수 없음', '3,283.4', '0.0', '304.6 KB']);
    expect(cells[0].getAttribute('title')).toBe('알 수 없음');
    for (const cell of cells.slice(1)) expect(cell.className).toContain('whitespace-nowrap');
  });

  it('ranks a service from 5 retransmissions on', () => {
    const row = (label: string, retransmissions: number, bytes: number) =>
      ({ ...breach(label), bytes, retransmissions, retransRate: retransmissions / (bytes / 1e9) });
    show(ReliabilityTab, reliability({ hotspots: [row('shop/once', 1, 1e5), row('shop/often', 90, 1e9)] }));
    expect(within(screen.getByTestId('toplist-reliability-hotspots')).getAllByRole('listitem').map((r) => r.textContent)).toHaveLength(1);
    expect(text('toplist-reliability-hotspots')).toContain('shop/often');
  });

  it('writes a correlation in words, without a status color', () => {
    show(ReliabilityTab, reliability({ correlation: { r: 0.82, n: 9 } }));
    expect(text('reliability-correlation')).toBe('RTT와 재전송의 상관계수 0.82, 강함');
    expect(screen.getByTestId('reliability-correlation').querySelector('[style]')).toBeNull();
  });
});

describe('DNS', () => {
  const dns = (over: Partial<DnsAggregate> = {}): DnsAggregate => ({
    enabled: true, topDomains: [], queryTypes: [], nameFlow: [], resolution: { nodes: [], links: [] },
    latency: { p50: 1, p90: 2, p95: 3, max: 4, count: 5 },
    failures: [{ key: 'shop', label: 'shop', nxdomain: 2500, servfail: 0, total: 5000, failRate: 0.5 }], ...over,
  });
  const icons = (el: Element) => el.querySelectorAll('svg').length;

  it('marks a failure code only when it occurred', () => {
    show(DnsTab, dns());
    const [nxdomain, servfail] = within(screen.getByTestId('toplist-dns-rcode')).getAllByRole('listitem');
    expect([nxdomain.textContent, icons(nxdomain)]).toEqual(['주의NXDOMAIN2.5K', 1]);
    expect([servfail.textContent, icons(servfail)]).toEqual(['SERVFAIL0', 0]);
  });

  it('lists the failure codes of a source without a slash', () => {
    show(DnsTab, dns());
    expect(text('toplist-dns-failures')).toContain('NXDOMAIN 2.5K, SERVFAIL 0');
  });

  it('marks the failure rate of a resolver only when there were failures', () => {
    const stat = { latencyP50: 1, latencyP95: 2, latencySampleCount: 9, count: 9 };
    show(DnsTab, dns({ bySource: { coredns: { ...stat, failRate: 0 }, resolver: { ...stat, failRate: 0.065 } } }));
    const rows = within(screen.getByTestId('dns-resolver-compare')).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell').at(-1)!.textContent)).toEqual(['0.0%', '주의6.5%']);
  });

  describe('with several clusters', () => {
    const TWO = ['blue', 'green'];
    const from = () => screen.queryByTestId('dns-clusters')?.textContent ?? null;

    it('has no figures of a cluster without a query log, and names those that have one', () => {
      show(DnsTab, dns({ clusters: ['green'] }), 'ko', 'blue', TWO);
      expect(text('widget-dns-uncollected')).toContain('이 클러스터의 DNS 쿼리 로그는 수집하지 않습니다');
      expect(text('widget-dns-uncollected')).toContain('DNS 쿼리 로그를 수집하는 클러스터: green');
      expect(screen.queryByTestId('widget-dns-latency')).toBeNull();
    });

    it('says whose queries it shows', () => {
      show(DnsTab, dns({ clusters: ['green'] }), 'ko', 'all', TWO);
      expect(from()).toBe('DNS 쿼리 로그를 수집하는 클러스터: green');
      cleanup();
      show(DnsTab, dns({ clusters: ['green'] }), 'ko', 'green', TWO);
      expect(from()).toBeNull();
      expect(screen.getByTestId('widget-dns-latency')).toBeTruthy();
      cleanup();
      show(DnsTab, dns({ clusters: TWO }), 'ko', 'green', TWO);
      expect(from()).toBe('DNS 쿼리 로그를 수집하는 클러스터: blue, green. 이 탭의 값은 클러스터별로 나누지 않고 합한 것입니다');
      cleanup();
      show(DnsTab, dns({ clusters: ['green'] }), 'ko', 'all', ['green']);
      expect(from()).toBeNull();
    });

    it('says that the figures are not those of the chosen cluster when the collector does not tell whose they are', () => {
      show(DnsTab, dns(), 'ko', 'green', TWO);
      expect(from()).toBe('이 탭의 값은 클러스터별로 나누지 않고 합한 것입니다');
      cleanup();
      show(DnsTab, dns(), 'ko', 'all', TWO);
      expect(from()).toBeNull();
    });
  });

  it('loads with the common skeleton, never with the notice that logging is off', () => {
    show(DnsTab, null);
    expect(screen.getByTestId('dns-skeleton').querySelectorAll('.ui-skeleton').length).toBeGreaterThan(0);
    expect(screen.getByTestId('dns-skeleton').querySelector('.animate-pulse')).toBeNull();
    expect(screen.queryByTestId('widget-dns-disabled')).toBeNull();
  });
});

describe('scores', () => {
  const monitor = (name: string, status: MonitorScore['status']): MonitorScore =>
    ({ monitor: name, status, score: 79.4, nhiAvailabilityPct: 100, retransRate: 1036.14, timeoutRate: 0.4, bytes: 2.7e9 });
  const scorecard: ScorecardResult = {
    monitors: [monitor('a', 'danger'), monitor('b', 'warn'), monitor('c', 'ok')],
    overall: { availabilityPct: 100, score: 86 }, breachTimeline: [], worst: [],
  };

  it('gives a pill to a monitor with a problem only', () => {
    show(ScorecardTab, scorecard);
    const rows = screen.getAllByTestId('scorecard-monitor-row');
    expect(rows.map((r) => [...r.querySelectorAll('.rounded-full')].map((e) => e.textContent))).toEqual([['위험'], ['주의'], []]);
    expect(rows[2].textContent).toContain('정상');
  });

  it('gives the availability no verdict and marks the score, which is lowered by retransmissions too', () => {
    show(ScorecardTab, scorecard);
    expect(text('chart-gauge')).toBe('100.0%가용성');
    expect(text('scorecard-overall-score')).toBe('점수86주의');
  });

  it('marks a service from 5 events on', () => {
    const worst = [5, 4].map((n) => ({
      key: `s${n}`, label: `s${n}`, bytes: 20e6, retransmissions: n, timeouts: 0, retransRate: n / 0.02, timeoutRate: 0,
    }));
    show(ScorecardTab, { ...scorecard, worst });
    expect(within(screen.getByTestId('toplist-scorecard-worst')).getAllByRole('listitem').map((r) => r.querySelectorAll('svg').length)).toEqual([1, 0]);
  });

  it('writes the unit in the heading of a rate and names the traffic below it', () => {
    show(ScorecardTab, scorecard);
    expect(screen.getAllByTestId('scorecard-monitor-row')[0].textContent)
      .toBe('a위험점수79가용성100.0%재전송/GB1,036.1타임아웃/GB0.4전송량2.7 GB');
  });
});

describe('cost and efficiency', () => {
  const byCategory = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, { bytes: 1e9, usd: 0.5 }])) as EfficiencyResult['byCategory'];
  const points = [{ t: '2026-12-30T03:00:00Z', v: 1 }, { t: '2026-12-30T03:05:00Z', v: 2 }];
  const efficiency: EfficiencyResult = {
    totalBytes: 10, billedBytes: 4, freeBytes: 6, billedRatio: 0.4, byCategory, windowUsd: 1, monthlyUsdRunRate: 720,
    topCrossAz: [{ key: 'p', label: 'shop/cart ↔ shop/db', usd: 1, bytes: 280.8e6 } as EfficiencyResult['topCrossAz'][number]],
    trend: { label: 'usd', points },
  };

  it('gives the verdict on the billed share once, not on the monthly cost again', () => {
    show(EfficiencyTab, efficiency);
    expect(within(screen.getByTestId('insights-efficiency-panel')).getAllByText('주의')).toHaveLength(1);
    expect(text('widget-efficiency-ratio')).toContain('주의');
    expect(text('stat-efficiency-monthly')).toBe('월 환산 비용 (30일)$720.00');
  });

  it('draws no small trend line in a tile', () => {
    show(EfficiencyTab, efficiency);
    expect(screen.getByTestId('widget-efficiency-runrate').querySelector('.ztd-root')).toBeNull();
    cleanup();
    show(CostTab, { totalUsd: 1.5, byCategory, top: [], stream: [], regionArcs: [], series: [{ label: 'INTER_AZ', points }] });
    expect(text('stat-cost-total')).toContain('$1.50');
    expect(screen.getByTestId('widget-cost-total').querySelector('.ztd-root')).toBeNull();
  });

  it('names the ranking of all billed paths by what it holds', () => {
    show(EfficiencyTab, efficiency);
    expect(text('widget-efficiency-top')).toContain('요금이 많은 경로');
  });

  it('never cuts the traffic of a path with a long name', () => {
    show(EfficiencyTab, efficiency);
    const sub = within(screen.getByTestId('toplist-efficiency-top')).getByText('280.8 MB');
    expect(sub.className).not.toContain('truncate');
  });
});

it('dependencies: names the well-known ports and says how much traffic had no port', () => {
  show(DependenciesTab, {
    sankey: { nodes: [], links: [] }, sankeyTruncated: false, namespaces: [], categories: [], pareto: [],
    ports: [{ port: 443, bytes: 2e9, count: 3 }, { port: 9402, bytes: 1e9, count: 2 }], portlessBytes: 5e8,
    pathTree: { name: 'all', value: 0, children: [] }, pathTreeTruncated: false,
    concentration: { n: 3, entropy: 0.6, gini: 0.92, topShare: 0.094 },
  } as unknown as DependenciesLensResult);
  const [https, other] = within(screen.getByTestId('toplist-deps-ports')).getAllByRole('listitem');
  expect(https.textContent).toContain('HTTPS (443)');
  expect(other.textContent).toContain('9402');
  expect(text('widget-deps-ports')).toContain('포트를 알 수 없는 500 MB는 제외했습니다');
});

it('dependencies: the tiles of the concentration share the line of their numbers', () => {
  show(DependenciesTab, {
    sankey: { nodes: [], links: [] }, sankeyTruncated: false, ports: [], namespaces: [], categories: [], pareto: [],
    pathTree: { name: 'all', value: 0, children: [] }, pathTreeTruncated: false,
    concentration: { n: 3, entropy: 0.6, gini: 0.92, topShare: 0.094 },
  } as unknown as DependenciesLensResult);
  expect(screen.getByTestId('stat-dependencies-entropy').parentElement!.className).toContain('ui-stat-row');
  expect(text('stat-dependencies-top-share')).toBe('1위 통신 쌍의 비중9.4%');
});
