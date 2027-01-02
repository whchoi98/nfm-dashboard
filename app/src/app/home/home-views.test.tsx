// The lower half of the operations home: per-role summaries and rankings.
// The real hooks run; only fetch and the router are replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ZtdProvider from '@/components/charts/ztd/ZtdProvider';
import type { HomePayload, RankRow, Ranking } from '@/lib/analytics/entity-ranking';
import type { Mover } from '@/lib/analytics/movers';
import { DEFAULT_FILTERS } from '@/lib/analytics/filters';
import { ClusterProvider } from '@/components/ClusterContext';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import HomePage from '../page';
import ViewContent from './ViewContent';

const push = vi.fn();
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (cb: () => void) => {
    window.addEventListener('popstate', cb);
    return () => window.removeEventListener('popstate', cb);
  };
  return {
    useRouter: () => ({ push }),
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});

const row = (name: string, over: Partial<RankRow> = {}): RankRow => ({
  key: name, name, sub: null, namespace: null, total: 3e9,
  aux: { kind: 'share', value: 0.5 }, spark: [1, 2, 3], ...over,
});
const ranking = (rows: RankRow[], excludedShare: number | null = 0): Ranking => ({ rows, excludedShare });
const mover = (key: string, over: Partial<Mover> = {}): Mover => ({
  key, label: key, metric: 'DATA_TRANSFERRED', current: 2e9, prior: 1e9,
  deltaPct: 100, direction: 'up', wentSilent: false, ...over,
});

type View = HomePayload['view'];
const infra = (buckets = 12): HomePayload => ({
  view: 'infra', buckets, errorRates: [], monthlyUsd: 123.45, billedRatio: 0.42,
  instances: ranking([row('i-0abc', { sub: 'apne2-az1' })]),
  az: { cells: [{ a: 'apne2-az1', b: 'apne2-az2', bytes: 5e6 }], sameAzShare: 0, unknownShare: 0 },
  billed: [{ key: 'p', name: 'shop/cart ↔ shop/db', usd: 1.5, bytes: 7e9,
    hint: 'costHint.colocate', edgeHash: 'billed-edge' }],
});
const network = (buckets = 12): HomePayload => ({
  view: 'network', buckets, errorRates: [], topShare: 0.37, breachCount: 2,
  retransPaths: ranking([row('shop/cart ↔ shop/db',
    { total: 40, aux: { kind: 'perGb', value: 12.34 }, edgeHash: 'retrans-edge' })]),
  components: ranking([row('nat-1', { sub: 'AWS::EC2::NatGateway' })]),
  categories: ranking([row('INTER_AZ')]),
});
const kubernetes = (buckets = 12, namespaces = ranking([row('shop', { namespace: 'shop' })], 0.74)): HomePayload =>
  ({ view: 'kubernetes', buckets, errorRates: [], namespaces });

const dnsOn = {
  enabled: true,
  latency: { p50: 1, p90: 2, p95: 41.6, max: 60, count: 10 },
  failures: [
    { key: 'shop', label: 'shop', nxdomain: 6, servfail: 0, total: 100, failRate: 0.06 },
    { key: '10.0.1.5', label: '10.0.1.5', nxdomain: 3, servfail: 1, total: 50, failRate: 0.08 },
    { key: 'fd00::12', label: 'fd00::12', nxdomain: 1, servfail: 1, total: 50, failRate: 0.04 },
  ],
};
const monitor = (name: string, status: string, nhiAvailabilityPct: number | null = 100) =>
  ({ monitor: name, status, nhiAvailabilityPct });
const scorecard = {
  monitors: [monitor('a', 'ok'), monitor('b', 'warn'), monitor('c', 'ok')],
  overall: { availabilityPct: 99.5, score: 82.4 },
};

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
const param = (url: string, key: string) => new URL(url, 'http://x').searchParams.get(key);
const payloadFor = (url: string) => {
  const buckets = Number(param(url, 'buckets'));
  const view = param(url, 'view') as View;
  return { infra, network, kubernetes: (b: number) => kubernetes(b) }[view](buckets);
};
const never = () => new Promise(() => {});

beforeEach(() => {
  push.mockClear();
  replies = {
    '/api/home': payloadFor,
    '/api/attention': { items: [], observed: true, compared: true },
    '/api/alerts': { alarms: [], events: [], unavailable: [] },
    '/api/kpis': (url: string) => ({
      kpis: Object.fromEntries(['dataTransferred', 'retransmissions', 'timeouts', 'rtt']
        .map((k) => [k, { value: 1, deltaPct: null, spark: [] }])),
      rttP50: null, rttP95: null, nhi: 0, buckets: Number(param(url, 'buckets')), traffic: [],
      status: null, coverage: null, metricsAvailable: true,
    }),
    '/api/status': { cycleTs: '2026-12-30T03:05:00Z', stats: null, ageSeconds: 60 },
    '/api/topology': { nodes: [{ namespace: 'shop' }] },
    '/api/analytics/scorecard': scorecard,
    '/api/analytics/dns': dnsOn,
    '/api/analytics/movers': {
      dataTransferred: [mover('shop/cart'), mover('shop/new', { prior: 0, deltaPct: null }),
        mover('shop/old', { current: 0, deltaPct: -100, direction: 'down' })],
      retransmissions: [], timeouts: [], silent: [],
    },
  };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const at = (url: string) => window.history.replaceState(null, '', url);
const renderHome = async (url = '/', clusters: string[] = []) => {
  at(url);
  const result = render(<LanguageProvider><ClusterProvider clusters={clusters}><ZtdProvider><HomePage /></ZtdProvider></ClusterProvider></LanguageProvider>);
  await act(async () => {});
  return result;
};
const panel = () => screen.getByRole('tabpanel');
const card = (id: string) => screen.getByTestId(id);
const text = (id: string) => card(id).textContent!;
const link = (id: string, name: string | RegExp) => within(card(id)).getByRole('link', { name });
const href = (id: string, name: string | RegExp) => link(id, name).getAttribute('href');
const select = (label: string, value: string) =>
  act(async () => fireEvent.change(screen.getByLabelText(label), { target: { value } }));
const tab = (name: string) => act(async () => fireEvent.click(screen.getByRole('tab', { name })));

describe('which payload is shown', () => {
  it('switching from infra to kubernetes while the old payload is still held shows loading, not a crash', async () => {
    replies['/api/home'] = (url: string) => (param(url, 'view') === 'infra' ? payloadFor(url) : never());
    await renderHome('/?view=infra');
    expect(text('summary-card-cost')).toContain('$123.45');
    await tab('쿠버네티스');
    expect(within(card('rank-namespaces')).getByRole('status').textContent).toContain('불러오는 중');
    expect(within(panel()).queryByText('i-0abc')).toBeNull();
  });

  it('switching 1h to 7d shows loading until buckets matches', async () => {
    let release!: (v: unknown) => void;
    replies['/api/home'] = (url: string) =>
      param(url, 'buckets') === '12' ? payloadFor(url) : new Promise((r) => { release = r; });
    await renderHome('/?view=network&range=1h');
    expect(text('summary-card-concentration')).toContain('37%');
    await select('기간', '7d');
    expect(within(card('rank-retrans-paths')).getByRole('status')).toBeTruthy();
    expect(text('summary-card-concentration')).not.toContain('37%');
    await act(async () => release(network(2016)));
    expect(text('summary-card-concentration')).toContain('37%');
    expect(within(card('rank-retrans-paths')).queryByRole('status')).toBeNull();
  });

  it('requests only the selected view; view=null requests nothing', async () => {
    render(
      <LanguageProvider>
        <ViewContent view={null} filters={DEFAULT_FILTERS} ready current={null} kpisFailed={false} />
      </LanguageProvider>,
    );
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    cleanup();

    await renderHome('/?view=network&range=24h&namespace=shop&category=INTER_AZ');
    expect(requested('/api/home')).toEqual([
      '/api/home?view=network&buckets=288&namespace=shop&category=INTER_AZ']);
    expect(requested('/api/analytics/scorecard')).toEqual(['/api/analytics/scorecard?buckets=12']);
    expect(requested('/api/analytics/movers')).toEqual([]);
    expect(requested('/api/analytics/dns')).toEqual([]);
    cleanup();
    fetchMock.mockClear();

    await renderHome('/?view=kubernetes&range=24h&namespace=shop&category=INTER_AZ');
    expect(requested('/api/analytics/movers')).toEqual([
      '/api/analytics/movers?buckets=12&namespace=shop&category=INTER_AZ&named=1']);
    expect(requested('/api/analytics/dns')).toEqual(['/api/analytics/dns']);
    expect(requested('/api/analytics/scorecard')).toEqual([]);
  });
});

describe('a response answers only its own filters', () => {
  const FILTERS = [['namespace', '네임스페이스', 'shop'], ['category', '범주', 'INTER_AZ']] as const;
  const loading = (id: string) => within(card(id)).queryByRole('status');
  /** Replies at once without the filter; with it, `filtered` decides. */
  const onFilter = (path: string, key: string, filtered: () => unknown) => {
    const plain = replies[path];
    replies[path] = (url: string) =>
      param(url, key) ? filtered() : typeof plain === 'function' ? plain(url) : plain;
  };

  it.each(FILTERS)('changing the %s shows loading in the ranking cards until the new response', async (key, label, value) => {
    let release!: (v: unknown) => void;
    onFilter('/api/home', key, () => new Promise((r) => { release = r; }));
    await renderHome('/?view=network');
    expect(text('rank-components')).toContain('nat-1');
    await select(label, value);
    for (const id of ['rank-retrans-paths', 'rank-components', 'rank-categories']) {
      expect(loading(id)).toBeTruthy();
    }
    expect(text('rank-components')).not.toContain('nat-1');
    expect(text('summary-card-concentration')).not.toContain('37%');
    await act(async () => release(network()));
    expect(text('rank-components')).toContain('nat-1');
    expect(loading('rank-components')).toBeNull();
  });

  it.each(FILTERS)('changing the %s shows loading in the service changes until the new response', async (key, label, value) => {
    let release!: (v: unknown) => void;
    onFilter('/api/analytics/movers', key, () => new Promise((r) => { release = r; }));
    await renderHome('/?view=kubernetes');
    expect(text('rank-changes')).toContain('shop/cart');
    await select(label, value);
    expect(loading('rank-changes')).toBeTruthy();
    expect(text('rank-changes')).not.toContain('shop/cart');
    await act(async () => release({
      dataTransferred: [mover('pay/api')], retransmissions: [], timeouts: [], silent: [] }));
    expect(text('rank-changes')).toContain('pay/api');
  });

  it.each(FILTERS)('a failing request after a %s change shows the error and no old value', async (key, label, value) => {
    onFilter('/api/home', key, failed);
    onFilter('/api/analytics/movers', key, failed);
    await renderHome('/?view=kubernetes');
    expect(text('rank-namespaces')).toContain('74%');
    await select(label, value);
    for (const id of ['rank-namespaces', 'rank-changes']) {
      expect(text(id)).toContain('오류가 발생했습니다');
    }
    expect(text('rank-namespaces')).not.toContain('74%');
    expect(text('rank-changes')).not.toContain('shop/cart');
  });
});

describe('view contents', () => {
  it('infra: monthly cost, billed ratio, healthy monitors x/y, instances, AZ heatmap, billed paths with a translated hint', async () => {
    await renderHome('/?view=infra');
    expect(text('summary-card-cost')).toContain('$123.45');
    expect(within(card('summary-card-cost')).getByRole('link').getAttribute('href')).toBe('/cost');
    expect(text('summary-card-billed')).toContain('42%');
    expect(within(card('summary-card-billed')).getByRole('link').getAttribute('href')).toBe('/insights?tab=efficiency');
    expect(text('summary-card-monitors')).toContain('2/3');
    expect(text('summary-card-monitors')).toContain('주의');
    expect(within(card('summary-card-monitors')).getByRole('link').getAttribute('href')).toBe('/monitors');
    expect(text('rank-instances')).toContain('i-0abc');
    expect(text('rank-instances')).toContain('apne2-az1');
    expect(text('rank-instances')).toContain('3 GB');
    expect(text('rank-instances')).toContain('50.0%');
    expect(card('rank-az').querySelector('svg')).toBeTruthy();
    expect(text('rank-billed')).toContain('$1.50');
    expect(text('rank-billed')).toContain('7 GB');
    expect(text('rank-billed')).toContain('같은 AZ에 두는 방안 검토');
    expect(text('rank-billed')).not.toContain('costHint.');
  });

  it('network: score and availability, concentration, breach count, retrans paths, components, categories', async () => {
    await renderHome('/?view=network');
    expect(text('summary-card-reliability')).toContain('82/100');
    expect(text('summary-card-reliability')).toContain('가용성 99.5%');
    expect(text('summary-card-reliability')).toContain('주의');
    expect(within(card('summary-card-reliability')).getByRole('link').getAttribute('href')).toBe('/insights?tab=scorecard');
    expect(text('summary-card-concentration')).toContain('37%');
    expect(within(card('summary-card-concentration')).getByRole('link').getAttribute('href')).toBe('/insights?tab=dependencies');
    expect(text('summary-card-breaches')).toContain('2');
    expect(text('summary-card-breaches')).toContain('주의');
    expect(within(card('summary-card-breaches')).getByRole('link').getAttribute('href')).toBe('/insights?tab=reliability');
    expect(text('rank-retrans-paths')).toContain('40');
    expect(text('rank-retrans-paths')).toContain('12.3');
    expect(text('rank-components')).toContain('nat-1');
    expect(text('rank-categories')).toContain('AZ 간');
    // A category is its colour and its name, as in every table.
    expect(card('rank-categories').querySelectorAll('tbody [style*="background-color"]')).toHaveLength(1);
  });

  it('keeps the numbers of the summary cards on one line: the status stands beside the label', async () => {
    await renderHome('/?view=network');
    const cards = ['summary-card-reliability', 'summary-card-concentration', 'summary-card-breaches'].map(card);
    // The rows of the grid are shared by the cards of a row (.ui-stat-row): label line, then number.
    expect(cards.map((c) => c.children.length)).toEqual([2, 2, 2]);
    expect(cards[0].parentElement!.className).toContain('ui-stat-row');
    expect(cards.map((c) => c.children[0].textContent)).toEqual(['신뢰성 점수주의', '트래픽 집중도', '기준 초과 대상 수주의']);
    expect(cards.map((c) => c.children[1].firstElementChild!.textContent)).toEqual(['82/100', '37%', '2']);
  });

  it('kubernetes: DNS failure rate and p95, namespaces, service changes, DNS failures', async () => {
    await renderHome('/?view=kubernetes');
    expect(text('summary-card-dns')).toContain('6.0%');
    expect(text('summary-card-dns')).toContain('위험');
    expect(within(card('summary-card-dns')).getByRole('link').getAttribute('href')).toBe('/insights?tab=dns');
    expect(text('summary-card-dns-p95')).toContain('42 ms');
    expect(text('rank-namespaces')).toContain('shop');
    const changes = card('service-changes');
    expect(changes.querySelector('svg')).toBeTruthy();
    const items = within(changes).getAllByRole('listitem').map((li) => li.textContent!);
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('1 GB');
    expect(items[0]).toContain('2 GB');
    expect(items[0]).toContain('100.0% 증가');
    expect(items[1]).toContain('신규');
    expect(items[2]).toContain('100.0% 감소');
    expect(href('service-changes', 'shop/cart')).toBe('/topology?focus=shop%2Fcart');
    const failures = within(card('rank-dns-failures')).getAllByRole('row').slice(1);
    expect(failures.map((r) => r.textContent!.includes('shop'))).toEqual([true, false, false]);
  });

  it('shows the text without a link for a mover /topology cannot find', async () => {
    replies['/api/analytics/movers'] = {
      dataTransferred: [mover('shop/10.0.1.5'), mover('10.0.1.6')],
      retransmissions: [], timeouts: [], silent: [],
    };
    await renderHome('/?view=kubernetes');
    expect(within(card('service-changes')).getAllByRole('listitem')).toHaveLength(2);
    expect(within(card('service-changes')).queryByRole('link')).toBeNull();
  });

  it('says that the prior hour cannot be compared instead of showing no change', async () => {
    replies['/api/analytics/movers'] = {
      dataTransferred: [], retransmissions: [], timeouts: [], silent: [], insufficientPrior: true };
    await renderHome('/?view=kubernetes');
    expect(text('rank-changes')).toContain('비교할 데이터가 부족합니다');
  });

  it('DNS off shows overview.summary.dnsOff, not 0%', async () => {
    replies['/api/analytics/dns'] = { enabled: false, failures: [], latency: { p95: 0, count: 0 } };
    await renderHome('/?view=kubernetes');
    for (const id of ['summary-card-dns', 'summary-card-dns-p95', 'rank-dns-failures']) {
      expect(text(id)).toContain('DNS 수집 안 함');
      expect(text(id)).not.toContain('0%');
      expect(text(id)).not.toMatch(/0 ?ms/);
    }
  });

  it('DNS rows mark client IPs and namespaces differently, including an IPv6 client', async () => {
    await renderHome('/?view=kubernetes');
    const rowOf = (name: string) =>
      within(card('rank-dns-failures')).getAllByRole('row').find((r) => r.textContent!.includes(name))!;
    expect(rowOf('shop').textContent).toContain('네임스페이스');
    for (const ip of ['10.0.1.5', 'fd00::12']) {
      expect(rowOf(ip).textContent).toContain('클라이언트 IP');
      expect(rowOf(ip).textContent).not.toContain('네임스페이스');
    }
    expect(href('rank-dns-failures', '10.0.1.5')).toBe('/insights?tab=dns');
    expect(href('rank-dns-failures', 'fd00::12')).toBe('/insights?tab=dns');
    expect(href('rank-dns-failures', 'shop')).toBe('/network?namespace=shop&range=1h');
  });

  it('cards show their basis: 전체, 최근 1시간 / 최근 1시간과 직전 1시간 / 전체, 최신 집계', async () => {
    await renderHome('/?view=infra');
    expect(text('summary-card-monitors')).toContain('전체, 최근 1시간');
    expect(text('summary-card-cost')).not.toContain('전체, 최근 1시간');
    await tab('네트워크');
    expect(text('summary-card-reliability')).toContain('전체, 최근 1시간');
    await tab('쿠버네티스');
    expect(text('rank-changes')).toContain('최근 1시간과 직전 1시간');
    for (const id of ['summary-card-dns', 'summary-card-dns-p95', 'rank-dns-failures']) {
      expect(text(id)).toContain('전체, 최신 집계');
    }
    expect(text('rank-namespaces')).not.toContain('전체');
  });

  it('dates the DNS cards by the stored aggregate', async () => {
    replies['/api/analytics/dns'] = { ...dnsOn, cycleTs: new Date(Date.now() - 200_000).toISOString() };
    await renderHome('/?view=kubernetes');
    for (const id of ['summary-card-dns', 'summary-card-dns-p95', 'rank-dns-failures']) {
      expect(text(id)).toContain('전체, 3분 전 집계');
    }
  });

  it('does not call a window without traffic healthy', async () => {
    replies['/api/home'] = {
      ...network(), breachCount: 0, retransPaths: { rows: [], excludedShare: null },
    };
    await renderHome('/?view=network');
    const breaches = text('summary-card-breaches');
    expect(breaches).toContain('—');
    expect(breaches).not.toContain('정상');
  });

  it('states no cost, share or concentration for a window without traffic', async () => {
    const none = { rows: [], excludedShare: null };
    replies['/api/home'] = (url: string) => (url.includes('view=infra')
      ? { ...infra(), monthlyUsd: 0, billedRatio: 0, instances: none }
      : { ...network(), topShare: 0, breachCount: 0, retransPaths: none });
    await renderHome('/?view=infra');
    for (const id of ['summary-card-cost', 'summary-card-billed']) expect(text(id)).toMatch(/—$/);
    cleanup();
    await renderHome('/?view=network');
    expect(text('summary-card-concentration')).toMatch(/—$/);
  });

  it('states the thresholds behind the breach count', async () => {
    await renderHome('/?view=network');
    expect(text('summary-card-breaches')).toContain('GB당 재전송 10, 타임아웃 5 초과이고 5건 이상');
  });

  it('shows a DNS p95 under 10 ms with decimals instead of 0 ms', async () => {
    replies['/api/analytics/dns'] = { enabled: true, failures: [], latency: { p95: 0.131, count: 10 } };
    await renderHome('/?view=kubernetes');
    expect(text('summary-card-dns-p95')).toContain('0.13 ms');
  });

  it('puts each end of a path on its own line, so that two paths from one source stay apart', async () => {
    await renderHome('/?view=network');
    const lines = [...link('rank-retrans-paths', 'shop/cart ↔ shop/db').children].map((el) => el.textContent);
    expect(lines).toEqual(['shop/cart', '↔ shop/db']);
  });

  it('row links: namespace → /network?namespace=…&range=…, instance → /search?q=…, path → /paths?edge=…, component and AZ → /network', async () => {
    await renderHome('/?view=infra&range=24h&namespace=shop&category=INTER_AZ');
    expect(href('rank-instances', 'i-0abc')).toBe('/search?q=i-0abc');
    expect(href('rank-billed', 'shop/cart ↔ shop/db')).toBe('/paths?edge=billed-edge');
    const azHref = '/network?namespace=shop&category=INTER_AZ&range=24h';
    expect(href('rank-az', /네트워크/)).toBe(azHref);
    fireEvent.click(card('rank-az').querySelector('.ztd-mark')!);
    expect(push).toHaveBeenLastCalledWith(azHref);

    await tab('네트워크');
    expect(href('rank-retrans-paths', 'shop/cart ↔ shop/db')).toBe('/paths?edge=retrans-edge');
    expect(href('rank-components', 'nat-1')).toBe(azHref);
    expect(href('rank-categories', 'AZ 간')).toBe(azHref);

    await tab('쿠버네티스');
    await select('범주', 'all');
    expect(href('rank-namespaces', 'shop')).toBe('/network?namespace=shop&range=24h');
    fireEvent.click(card('service-changes').querySelector('.ztd-mark')!);
    expect(push).toHaveBeenLastCalledWith('/topology?focus=shop%2Fcart');
  });

  it('the k8s footnote shows 74%, and no footnote when excludedShare is null', async () => {
    await renderHome('/?view=kubernetes');
    expect(text('rank-namespaces')).toContain('쿠버네티스 이름이 없는 전송량 74%');
    cleanup();
    replies['/api/home'] = kubernetes(12, ranking([row('shop')], null));
    await renderHome('/?view=kubernetes');
    expect(text('rank-namespaces')).not.toContain('쿠버네티스 이름이 없는');
  });

  it('an all-excluded ranking shows the empty text together with the footnote', async () => {
    replies['/api/home'] = kubernetes(12, ranking([], 1));
    await renderHome('/?view=kubernetes');
    expect(text('rank-namespaces')).toContain('아직 데이터가 없습니다');
    expect(text('rank-namespaces')).toContain('쿠버네티스 이름이 없는 전송량 100%');
  });

  it('cuts a long second line instead of breaking it, with the full text in title', async () => {
    const kind = 'WithAVeryLongResourceName';
    replies['/api/home'] = { ...network(), components: ranking([row('nat-1', { sub: `AWS::SomethingNew::${kind}` })]) };
    await renderHome('/?view=network');
    expect(within(card('rank-components')).getByTitle(kind).className).toContain('truncate');
  });

  it('keeps the full name in title, hides the trend column on narrow screens and accents only the first', async () => {
    replies['/api/home'] = kubernetes(12, ranking([row('shop'), row('pay')]));
    await renderHome('/?view=kubernetes');
    const table = within(card('rank-namespaces')).getByRole('table');
    expect(within(table).getByRole('link', { name: 'shop' }).getAttribute('title')).toBe('shop');
    expect(within(table).getByText('추세').className).toMatch(/hidden .*sm:table-cell/);
    // The trend is decoration: neither its header nor its cells reach assistive technology.
    expect(within(table).queryByRole('columnheader', { name: '추세' })).toBeNull();
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    for (const tr of within(table).getAllByRole('row').slice(1)) {
      expect(within(tr).getAllByRole('cell')).toHaveLength(3);
    }
    const accents = [...table.querySelectorAll<HTMLElement>('.ztd-root')]
      .map((el) => el.style.getPropertyValue('--ztd-accent'));
    expect(accents).toHaveLength(2);
    expect(accents[0]).not.toBe(accents[1]);
  });
});

describe('empty and period states', () => {
  const noFailures = (failures: unknown[]) => ({ ...dnsOn, failures });
  const clean = { key: 'shop', label: 'shop', nxdomain: 0, servfail: 0, total: 9, failRate: 0 };

  it('names an empty DNS failure ranking when queries were read', async () => {
    replies['/api/analytics/dns'] = noFailures([clean]);
    await renderHome('/?view=kubernetes');
    expect(text('rank-dns-failures')).toContain('DNS 실패가 없습니다');
    cleanup();
    replies['/api/analytics/dns'] = noFailures([]);
    await renderHome('/?view=kubernetes');
    expect(text('rank-dns-failures')).toContain('아직 데이터가 없습니다');
  });

  it('names an empty retransmission ranking when the window has traffic', async () => {
    replies['/api/home'] = { ...network(), retransPaths: ranking([], 0) };
    await renderHome('/?view=network');
    expect(text('rank-retrans-paths')).toContain('재전송이 없습니다');
    cleanup();
    replies['/api/home'] = { ...network(), retransPaths: ranking([], null) };
    await renderHome('/?view=network');
    expect(text('rank-retrans-paths')).toContain('아직 데이터가 없습니다');
  });

  const monitorCard = async (monitors: unknown[]) => {
    cleanup();
    replies['/api/analytics/scorecard'] = { ...scorecard, monitors };
    await renderHome('/?view=infra');
    // The label itself holds a status word.
    return text('summary-card-monitors').replace('모니터 정상', '');
  };

  it('does not call monitors healthy when no availability was read', async () => {
    const card_ = await monitorCard([monitor('a', 'ok', null), monitor('b', 'ok', null)]);
    expect(card_).toContain('—');
    expect(card_).not.toContain('2/2');
    expect(card_).not.toContain('정상');
  });

  it('counts monitors without availability as not confirmed, without a verdict', async () => {
    const card_ = await monitorCard([monitor('a', 'ok'), monitor('b', 'ok', null), monitor('c', 'ok', null)]);
    expect(card_).toContain('1/3');
    expect(card_).toContain('가용성을 확인하지 못한 모니터 2개');
    for (const word of ['정상', '주의', '위험']) expect(card_).not.toContain(word);
  });

  it('keeps the status of a monitor that is not ok beside unconfirmed ones', async () => {
    const card_ = await monitorCard([monitor('a', 'ok'), monitor('b', 'warn'), monitor('c', 'ok', null)]);
    expect(card_).toContain('1/3');
    expect(card_).toContain('주의');
  });

  it('shows no reliability score or status without an availability', async () => {
    replies['/api/analytics/scorecard'] = { ...scorecard, overall: { availabilityPct: null, score: 100 } };
    await renderHome('/?view=network');
    const card_ = text('summary-card-reliability');
    expect(card_).not.toContain('100/100');
    expect(card_).not.toContain('정상');
    // The label stays, so that it is clear which figure is missing.
    expect(card_).toContain('가용성 —%');
  });

  it('says that the billed amounts cover the selected range', async () => {
    await renderHome('/?view=infra');
    expect(text('rank-billed')).toContain('선택한 기간의 비용');
  });

  it('makes the chart clickable only when every row leads somewhere', async () => {
    replies['/api/analytics/movers'] = {
      dataTransferred: [mover('shop/cart'), mover('shop/10.0.1.5')],
      retransmissions: [], timeouts: [], silent: [],
    };
    await renderHome('/?view=kubernetes');
    const marks = card('service-changes').querySelectorAll('.ztd-mark');
    expect(marks.length).toBeGreaterThan(0);
    for (const mark of marks) fireEvent.click(mark);
    expect(push).not.toHaveBeenCalled();
    expect(href('service-changes', 'shop/cart')).toBe('/topology?focus=shop%2Fcart');
  });
});

describe('failures', () => {
  it('an extra API that fails affects its own cards only', async () => {
    delete replies['/api/analytics/scorecard'];
    await renderHome('/?view=infra');
    expect(text('summary-card-monitors')).toContain('—');
    expect(text('summary-card-monitors')).toContain('오류가 발생했습니다');
    expect(text('summary-card-cost')).toContain('$123.45');
    expect(text('rank-instances')).toContain('i-0abc');
  });

  it('a failing /api/home shows the error in the cards and leaves the rest', async () => {
    delete replies['/api/home'];
    await renderHome('/?view=network');
    for (const id of ['rank-retrans-paths', 'rank-components', 'rank-categories', 'widget-overview-golden']) {
      expect(text(id)).toContain('오류가 발생했습니다');
    }
    expect(text('summary-card-concentration')).toContain('—');
    expect(text('summary-card-reliability')).toContain('82/100');
  });

  it('shows — rather than a score when no monitor was read', async () => {
    replies['/api/analytics/scorecard'] = { monitors: [], overall: { availabilityPct: null, score: 0 } };
    await renderHome('/?view=network');
    expect(text('summary-card-reliability')).toContain('—');
    expect(text('summary-card-reliability')).not.toContain('0/100');
  });

  it('keeps the collection and coverage cards below every view', async () => {
    replies['/api/kpis'] = (url: string) => ({
      kpis: {}, buckets: Number(param(url, 'buckets')), traffic: [], nhi: null, metricsAvailable: true,
      status: null, coverage: { eksNodeCount: 7, standalone: [{ tagged: true, policyAttached: false }] },
    });
    await renderHome('/?view=infra');
    expect(text('coverage-card')).toContain('7');
    expect(text('coverage-card')).toContain('1/1');
    expect(screen.getByText('수집 상태')).toBeTruthy();
  });
});

describe('one of several clusters', () => {
  const TWO = ['blue', 'green'];
  const DNS = ['summary-card-dns', 'summary-card-dns-p95', 'rank-dns-failures'];

  it('is asked for by the rankings, the scorecard and the changes', async () => {
    await renderHome('/?view=network&cluster=blue', TWO);
    expect(requested('/api/analytics/scorecard')).toEqual(['/api/analytics/scorecard?buckets=12&cluster=blue']);
    expect(text('summary-card-reliability')).toContain('blue 클러스터, 최근 1시간');
    await tab('쿠버네티스');
    expect(requested('/api/home').at(-1)).toBe('/api/home?view=kubernetes&buckets=12&cluster=blue');
    expect(requested('/api/analytics/movers')).toEqual(['/api/analytics/movers?buckets=12&cluster=blue&named=1']);
  });

  it('has no DNS figures when only other clusters have a query log', async () => {
    replies['/api/analytics/dns'] = { ...dnsOn, enabled: false, clusters: ['green'], cycleTs: new Date(Date.now() - 200_000).toISOString() };
    await renderHome('/?view=kubernetes&cluster=blue', TWO);
    for (const id of DNS) {
      expect(text(id)).toContain('DNS 수집 안 함');
      expect(text(id)).not.toMatch(/\d%|\d ?ms/);
      // Nothing to date.
      expect(text(id)).not.toContain('집계');
    }
  });

  it('says whose DNS figures are shown when they are not those of all clusters', async () => {
    const cycleTs = new Date(Date.now() - 200_000).toISOString();
    replies['/api/analytics/dns'] = { ...dnsOn, clusters: ['green'], cycleTs };
    await renderHome('/?view=kubernetes', TWO);
    for (const id of DNS) expect(text(id)).toContain('클러스터 2개 중 DNS 로그가 있는 1개, 3분 전 집계');
    cleanup();
    replies['/api/analytics/dns'] = { ...dnsOn, clusters: TWO, cycleTs };
    await renderHome('/?view=kubernetes', TWO);
    for (const id of DNS) expect(text(id)).toContain('전체, 3분 전 집계');
  });

  it('says of which clusters the response times are, since only a CoreDNS log has them', async () => {
    const one = (cluster: string, p95: number | null) => ({ cluster, source: p95 === null ? 'resolver' : 'coredns', count: 9, failRate: 0, p95 });
    const show = async (...byCluster: object[]) => {
      cleanup();
      replies['/api/analytics/dns'] = { ...dnsOn, clusters: ['blue', 'green', 'red'], byCluster, cycleTs: new Date(Date.now() - 200_000).toISOString() };
      await renderHome('/?view=kubernetes', ['blue', 'green', 'red']);
      expect(text('summary-card-dns')).toContain('전체, 3분 전 집계');
      return text('summary-card-dns-p95');
    };
    expect(await show(one('blue', 42), one('green', null), one('red', null))).toContain('blue 클러스터, 3분 전 집계');
    expect(await show(one('blue', 42), one('green', 3), one('red', null))).toContain('클러스터 3개 중 CoreDNS 로그가 있는 2개, 3분 전 집계');
    expect(await show(one('blue', 42), one('green', 3), one('red', 1))).toContain('전체, 3분 전 집계');
  });

  it('has the DNS figures of the chosen cluster', async () => {
    replies['/api/analytics/dns'] = { ...dnsOn, clusters: TWO, cycleTs: new Date(Date.now() - 200_000).toISOString() };
    await renderHome('/?view=kubernetes&cluster=blue', TWO);
    expect(requested('/api/analytics/dns')).toEqual(['/api/analytics/dns?cluster=blue']);
    for (const id of DNS) expect(text(id)).toContain('blue 클러스터, 3분 전 집계');
    expect(text('summary-card-dns')).toContain('6.0%');
  });

  it('names the Resolver log, which has no response times', async () => {
    const source = { latencyP50: 0, latencyP95: 0, latencySampleCount: 0, failRate: 0, count: 0 };
    replies['/api/analytics/dns'] = { ...dnsOn, clusters: TWO, latency: { p50: 0, p90: 0, p95: 0, max: 0, count: 0 },
      bySource: { coredns: source, resolver: { ...source, count: 200 } }, cycleTs: new Date(Date.now() - 200_000).toISOString() };
    await renderHome('/?view=kubernetes&cluster=blue', TWO);
    for (const id of DNS) expect(text(id)).toContain('blue 클러스터의 Route 53 Resolver 로그, 3분 전 집계');
    expect(text('summary-card-dns-p95')).toContain('지연 데이터 없음');
  });

  it('tells a DNS log without a query from no log', async () => {
    replies['/api/analytics/dns'] = { ...dnsOn, enabled: false, failures: [], latency: { p95: 0, count: 0 }, clusters: TWO, minutes: 16,
      cycleTs: new Date(Date.now() - 200_000).toISOString() };
    await renderHome('/?view=kubernetes&cluster=blue', TWO);
    for (const id of DNS) expect(text(id)).not.toContain('DNS 수집 안 함');
    for (const id of DNS.slice(0, 2)) expect(text(id)).toContain('—');
    expect(text('rank-dns-failures')).toContain('최근 16분 동안 기록된 DNS 쿼리가 없습니다');
  });

  it('leads from a DNS source to its namespace, without choosing a cluster for the page to come back to', async () => {
    replies['/api/analytics/dns'] = { ...dnsOn, clusters: TWO, failures: [
      { key: 'shop@green', label: 'shop@green', nxdomain: 6, servfail: 0, total: 100, failRate: 0.06 },
      { key: '10.0.1.5@blue', label: '10.0.1.5@blue', nxdomain: 3, servfail: 1, total: 50, failRate: 0.08 }] };
    await renderHome('/?view=kubernetes', TWO);
    expect(href('rank-dns-failures', 'shop@green')).toBe('/network?namespace=shop&range=1h');
    expect(href('rank-dns-failures', '10.0.1.5@blue')).toBe('/insights?tab=dns');
  });

  it('leads from a service, a namespace and a path to the chosen cluster', async () => {
    await renderHome('/?view=kubernetes&cluster=blue&range=24h', TWO);
    expect(href('service-changes', 'shop/cart')).toBe('/topology?focus=shop%2Fcart&cluster=blue');
    expect(href('rank-namespaces', 'shop')).toBe('/network?namespace=shop&range=24h&cluster=blue');
  });

  it('says that the collection and the coverage are those of all clusters', async () => {
    replies['/api/kpis'] = (url: string) => ({
      kpis: {}, buckets: Number(param(url, 'buckets')), traffic: [], nhi: null, metricsAvailable: true,
      status: null, coverage: { eksNodeCount: 7, standalone: [] },
    });
    await renderHome('/?view=infra', TWO);
    expect(screen.queryByText('모든 클러스터 기준')).toBeNull();
    await act(async () => fireEvent.change(screen.getByLabelText('클러스터'), { target: { value: 'blue' } }));
    expect(screen.getAllByText('모든 클러스터 기준')).toHaveLength(2);
  });
});

describe('trends', () => {
  const t = (i: number) => `2026-12-30T1${i}:00:00Z`;
  const line = (v: number) => [0, 1].map((i) => ({ t: t(i), v }));
  const kpisWith = (total: unknown, traffic = [{ label: 'nfm-eks-a', points: line(1) }, { label: 'nfm-eks-b', points: line(2) }]) => (url: string) => ({
    kpis: {}, buckets: Number(param(url, 'buckets')), traffic, total, nhi: null, metricsAvailable: true, status: null, coverage: null });
  const legend = () => within(card('widget-overview-traffic')).getAllByRole('listitem').map((li) => li.textContent);

  it('come right below the key figures, before the view of the role and the collection', async () => {
    await renderHome('/?view=network');
    const order = [screen.getByTestId('kpi-row'), card('widget-overview-traffic'), card('widget-overview-golden'), screen.getByRole('tabpanel'), screen.getByText('수집 상태')];
    for (const [i, next] of order.slice(1).entries()) {
      expect(order[i].compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING, `${i}`).toBeTruthy();
    }
  });

  it('draw all traffic as one line next to yesterday, and the monitors on request', async () => {
    replies['/api/kpis'] = kpisWith({ points: line(3), daysBefore: 1, before: line(2), notBefore: [] });
    await renderHome('/?view=network');
    expect(legend()).toEqual(['어제 같은 시간', '전체']);
    await act(async () => fireEvent.click(within(card('widget-overview-traffic')).getByRole('button', { name: '모니터별' })));
    expect(legend()).toEqual(['nfm-eks-a', 'nfm-eks-b']);
  });

  it('say which clusters yesterday lacks, and that it could not be read', async () => {
    replies['/api/kpis'] = kpisWith({ points: line(3), daysBefore: 7, before: line(2), notBefore: ['blue'] });
    await renderHome('/?view=network&range=7d');
    expect(legend()).toEqual(['지난주 같은 시간', '전체']);
    expect(text('widget-overview-traffic')).toContain('지난주 같은 시간의 자료가 없는 곳: blue');
    cleanup();
    replies['/api/kpis'] = kpisWith({ points: line(3), daysBefore: 1, before: null, notBefore: [] });
    await renderHome('/?view=network');
    expect(text('widget-overview-traffic')).toContain('어제 같은 시간의 값을 확인하지 못했습니다');
  });

  it('offer no choice for a single monitor', async () => {
    replies['/api/kpis'] = kpisWith({ points: line(3), daysBefore: 1, before: line(2), notBefore: [] }, [{ label: 'nfm-eks-a', points: line(1) }]);
    await renderHome('/?view=network');
    expect(within(card('widget-overview-traffic')).queryByRole('button')).toBeNull();
  });
});
