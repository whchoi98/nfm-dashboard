// What the insight tabs show on given data: marks only for problems, a status once, no box in a box.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
const asked: (string | null)[] = [];
vi.mock('@/lib/use-polling', () => ({ usePolling: (url: string | null) => { asked.push(url); return poll; } }));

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

  it('marks the failure rate of a resolver like the operations home does', () => {
    const stat = { latencyP50: 1, latencyP95: 2, latencySampleCount: 9, count: 9 };
    const marks = (coredns: number, resolver: number) => {
      cleanup();
      show(DnsTab, dns({ bySource: { coredns: { ...stat, failRate: coredns }, resolver: { ...stat, failRate: resolver } } }));
      return within(screen.getByTestId('dns-resolver-compare')).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').at(-1)!.textContent);
    };
    expect(marks(0, 0.006)).toEqual(['0.0%', '0.6%']);
    expect(marks(0.02, 0.065)).toEqual(['주의2.0%', '위험6.5%']);
  });

  const stat = { latencyP50: 1, latencyP95: 2, latencySampleCount: 9, failRate: 0, count: 9 };
  const none = { latencyP50: 0, latencyP95: 0, latencySampleCount: 0, failRate: 0, count: 0 };
  const fromResolver = (over: Partial<DnsAggregate> = {}) => dns({
    latency: { p50: 0, p90: 0, p95: 0, max: 0, count: 0 }, bySource: { coredns: none, resolver: { ...stat, latencySampleCount: 0 } }, ...over });

  it('says of a source without queries that it has none, never 0%', () => {
    show(DnsTab, fromResolver());
    const [coredns, resolver] = within(screen.getByTestId('dns-resolver-compare')).getAllByRole('row').slice(1);
    expect(coredns.textContent).toBe('CoreDNS기록 없음');
    expect(resolver.textContent).toBe('Route 53 Resolver지연 데이터 없음0.0%');
  });

  it('says how long and when the queries were counted', () => {
    show(DnsTab, dns({ minutes: 16, cycleTs: new Date(Date.now() - 200_000).toISOString() }));
    expect(text('dns-window')).toBe('16분 동안의 쿼리, 3분 전 집계');
    expect(text('dns-searched')).toContain('실패로 세지 않습니다');
    cleanup();
    show(DnsTab, dns());
    expect(screen.queryByTestId('dns-window')).toBeNull();
    // Figures of an older collector count them.
    expect(screen.queryByTestId('dns-searched')).toBeNull();
  });

  it('says when the figures are not complete', () => {
    show(DnsTab, dns({ cut: true }));
    expect(text('dns-cut')).toContain('실제 쿼리 수는 여기 표시된 수보다 많습니다');
    cleanup();
    show(DnsTab, dns());
    expect(screen.queryByTestId('dns-cut')).toBeNull();
  });

  it('lists only sources with failures, and says so when there are none', () => {
    const source = (key: string, nxdomain: number) => ({ key, label: key, nxdomain, servfail: 0, total: 10, failRate: nxdomain / 10 });
    show(DnsTab, dns({ failures: [source('shop', 1), source('cart', 0)] }));
    expect(within(screen.getByTestId('toplist-dns-failures')).getAllByRole('listitem')).toHaveLength(1);
    cleanup();
    show(DnsTab, dns({ failures: [source('cart', 0)] }));
    for (const id of ['widget-dns-failures', 'widget-dns-nxdomain', 'widget-dns-rcode']) expect(text(id)).toContain('DNS 실패가 없습니다');
  });

  it('says what the Resolver log lacks, and shows no value that it cannot have', () => {
    show(DnsTab, fromResolver({ topDomains: [{ name: 'x.com', count: 9, internal: false }] }));
    expect(text('dns-resolver-only')).toContain('CoreDNS가 캐시로 답한 쿼리');
    expect(text('widget-dns-latency')).toContain('지연 데이터 없음');
    // No name inside the cluster is in this log, so 0% internal would be no finding.
    expect(screen.queryByTestId('widget-dns-intext')).toBeNull();
    cleanup();
    show(DnsTab, dns({ bySource: { coredns: stat, resolver: stat } }));
    expect(screen.queryByTestId('dns-resolver-only')).toBeNull();
    expect(screen.getByTestId('widget-dns-intext')).toBeTruthy();
  });

  describe('with several clusters', () => {
    const THREE = ['blue', 'green', 'red'];
    const byCluster = [
      { cluster: 'blue', source: 'coredns' as const, count: 9000, failRate: 0.5, p95: 2 },
      { cluster: 'green', source: 'resolver' as const, count: 40, failRate: 0, p95: null },
      { cluster: null, source: 'resolver' as const, count: 7, failRate: 0, p95: null },
    ];
    const rows = () => within(screen.getByTestId('dns-by-cluster')).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent));

    it('asks for the chosen cluster', () => {
      show(DnsTab, dns(), 'ko', 'all', THREE);
      expect(asked.at(-1)).toBe('/api/analytics/dns');
      cleanup();
      show(DnsTab, dns(), 'ko', 'green', THREE);
      expect(asked.at(-1)).toBe('/api/analytics/dns?cluster=green');
    });

    it('has no figures of a cluster without a query log, and names those that have one', () => {
      show(DnsTab, dns({ enabled: false, clusters: ['green'] }), 'ko', 'blue', THREE);
      expect(text('widget-dns-uncollected')).toContain('이 클러스터의 DNS 쿼리 로그가 없습니다');
      expect(text('widget-dns-uncollected')).toContain('DNS 쿼리 로그를 수집하는 클러스터: green');
      expect(screen.queryByTestId('widget-dns-latency')).toBeNull();
    });

    it('tells a log without a query from no log', () => {
      show(DnsTab, dns({ enabled: false, clusters: ['blue'], minutes: 16 }), 'ko', 'blue', THREE);
      expect(text('widget-dns-quiet')).toContain('최근 16분 동안 기록된 DNS 쿼리가 없습니다');
      expect(screen.queryByTestId('widget-dns-disabled')).toBeNull();
    });

    it('shows every cluster side by side, also the one without a log', () => {
      show(DnsTab, dns({ clusters: ['blue', 'green'], byCluster }), 'ko', 'all', THREE);
      expect(rows()).toEqual([
        ['blue', '위험50.0%', '9K', '2.00 ms', 'CoreDNS'],
        ['green', '0.0%', '40', '—', 'Route 53 Resolver'],
        ['클러스터 밖의 인스턴스', '0.0%', '7', '—', 'Route 53 Resolver'],
        ['red', '—', '—', '—', '로그 없음'],
      ]);
    });

    it('names the clusters of the response times, unless one is chosen or all have them', () => {
      show(DnsTab, dns({ clusters: ['blue', 'green'], byCluster }), 'ko', 'all', THREE);
      expect(text('dns-timed')).toBe('CoreDNS 로그가 있는 클러스터의 응답 시간: blue');
      cleanup();
      show(DnsTab, dns({ clusters: ['blue', 'green'] }), 'ko', 'blue', THREE);
      expect(screen.queryByTestId('dns-timed')).toBeNull();
      cleanup();
      show(DnsTab, dns({ clusters: THREE, byCluster: THREE.map((cluster) => ({ ...byCluster[0], cluster })) }), 'ko', 'all', THREE);
      expect(screen.queryByTestId('dns-timed')).toBeNull();
    });

    it('sorts the clusters by any column, those without a value last', () => {
      show(DnsTab, dns({ clusters: ['blue', 'green'], byCluster }), 'ko', 'all', THREE);
      fireEvent.click(within(screen.getByTestId('dns-by-cluster')).getByTestId('sort-header-cluster'));
      expect(rows().map((r) => r[0])).toEqual(['red', 'green', 'blue', '클러스터 밖의 인스턴스']);
      fireEvent.click(within(screen.getByTestId('dns-by-cluster')).getByTestId('sort-header-count'));
      expect(rows().map((r) => r[0])).toEqual(['blue', 'green', '클러스터 밖의 인스턴스', 'red']);
    });

    it('opens a cluster from its row', () => {
      const onCluster = vi.fn();
      poll = { data: dns({ clusters: ['blue', 'green'], byCluster }), error: null, loading: false };
      render(<LanguageProvider initialLang="ko"><ClusterProvider clusters={THREE}><DnsTab filters={DEFAULT_FILTERS} onCluster={onCluster} /></ClusterProvider></LanguageProvider>);
      const table = within(screen.getByTestId('dns-by-cluster'));
      fireEvent.click(table.getByRole('button', { name: 'green' }));
      expect(onCluster).toHaveBeenCalledWith('green');
      expect(table.queryByRole('button', { name: 'red' })).toBeNull();
      expect(table.queryByRole('button', { name: '클러스터 밖의 인스턴스' })).toBeNull();
    });

    it('has no table of clusters for a chosen one or for a single one', () => {
      show(DnsTab, dns({ clusters: ['blue', 'green'] }), 'ko', 'green', THREE);
      expect(screen.queryByTestId('dns-by-cluster')).toBeNull();
      cleanup();
      show(DnsTab, dns({ clusters: ['blue'], byCluster }), 'ko', 'all', ['blue']);
      expect(screen.queryByTestId('dns-by-cluster')).toBeNull();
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
    totalBytes: 10, billedBytes: 4, freeBytes: 6, billedRatio: 0.4, byCategory, windowUsd: 1, monthlyUsdRunRate: 720, monthFactor: 720,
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
    show(CostTab, { totalUsd: 1.5, monthFactor: 720, byCategory, top: [], stream: [], regionArcs: [], series: [{ label: 'INTER_AZ', points }] });
    expect(text('stat-cost-total')).toContain('$1.50');
    expect(screen.getByTestId('widget-cost-total').querySelector('.ztd-root')).toBeNull();
  });

  it('gives the amounts for a month, and no verdict that depends on the length of the range', () => {
    const top = [{ key: 'p', label: 'shop/cart ↔ shop/db', bytes: 1e9, usd: 0.01, category: 'INTER_AZ' as const }];
    show(CostTab, { totalUsd: 1.5, monthFactor: 720, byCategory, top, stream: [], regionArcs: [], series: [] });
    expect(text('stat-cost-monthly')).toBe('월 환산 비용 (30일)$1,080.00');
    expect(text('stat-cost-total')).toBe('선택한 기간의 비용$1.50');
    expect(text('toplist-cost-top')).toContain('$7.20');
    cleanup();
    show(EfficiencyTab, efficiency);
    expect(text('toplist-efficiency-top')).toContain('$720.00');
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
