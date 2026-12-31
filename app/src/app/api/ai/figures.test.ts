import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as ddb from '@/lib/ddb';
import * as cw from '@/lib/cw-metrics';
import { readAlarms } from '@/lib/cw-alarms';
import { parseView, type AnalysisKind, type Figures } from '@/lib/chat/types';
import type { DestCategory, DnsAggregate, EndpointInfo, FlowEdge, MetricName } from '@/lib/types';
import en from '@/lib/i18n/translations/en.json';
import { readFigures } from './figures';

vi.mock('@/lib/ddb', async (original) => ({
  ...(await original<typeof ddb>()),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  windowEnd: vi.fn(async () => Date.parse('2026-12-31T00:00:00Z')),
  getFlowsWindow: vi.fn(), getFlowsWindowPair: vi.fn(), getTopology: vi.fn(), getDns: vi.fn(),
  getCollectionStatus: vi.fn(), getCollectionHistory: vi.fn(async () => []),
}));
vi.mock('@/lib/cw-metrics', async (original) => ({ ...(await original<typeof cw>()), getNfmMetrics: vi.fn() }));
vi.mock('@/lib/cw-alarms', () => ({ readAlarms: vi.fn() }));

const GB = 1e9;
const pod = (ns: string, name: string, az = 'a'): EndpointInfo =>
  ({ ip: `10.0.0.${name.length}${ns.length}`, podNamespace: ns, serviceName: name, podName: `${name}-0`, az, vpcId: 'vpc-1' });
let n = 0;
const flow = (a: EndpointInfo, b: EndpointInfo, metric: MetricName, value: number, category: DestCategory = 'INTRA_AZ',
  bucket = '2026-12-31T00:00:00Z'): FlowEdge =>
  ({ edgeHash: `e${n++}`, monitor: 'nfm-eks-one', metric, value, category, bucket, unit: '', a, b });
const web = pod('shop', 'web'), api = pod('shop', 'api', 'c'), cart = pod('shop', 'cart'), log = pod('obs', 'loki', 'c');
const FLOWS = [
  flow(web, api, 'DATA_TRANSFERRED', 2 * GB, 'INTER_AZ'), flow(web, api, 'RETRANSMISSIONS', 30, 'INTER_AZ'),
  flow(web, cart, 'DATA_TRANSFERRED', 5 * GB), flow(web, cart, 'TIMEOUTS', 4),
  flow(cart, log, 'DATA_TRANSFERRED', 1 * GB, 'INTER_AZ'), flow(cart, log, 'RETRANSMISSIONS', 2, 'INTER_AZ'),
];
const twelve = Array.from({ length: 12 }, (_, i) => new Date(Date.parse('2026-12-31T00:00:00Z') - i * 300_000).toISOString());
/** Each value spread over a full hour, so that two hours can be compared. */
const hour = (flows: FlowEdge[], factor = 1) =>
  flows.flatMap((f) => twelve.map((bucket) => ({ ...f, bucket, value: (f.value * factor) / 12 })));

const DNS: DnsAggregate = {
  enabled: true, topDomains: [{ name: 'api.example.com', count: 9, internal: false }],
  failures: [{ key: 'a', label: 'shop/web-0', nxdomain: 1, servfail: 0, total: 1, failRate: 1 },
    { key: 'b', label: 'shop/api-0', nxdomain: 40, servfail: 2, total: 100, failRate: 0.42 }],
  latency: { p50: 0.08, p90: 0.1, p95: 0.14, max: 4, count: 10 }, queryTypes: [],
  resolution: { nodes: [], links: [] }, nameFlow: [], cycleTs: '2026-12-31T00:00:00Z',
};
const series = (metric: string, monitor: string, values: number[]) =>
  ({ [`${metric}:${monitor}`]: { metric, monitor, timestamps: values.map((_, i) => twelve[i]), values } });
const METRICS = {
  ...series('DataTransferred', 'nfm-eks-one', [GB, GB]), ...series('HealthIndicator', 'nfm-eks-one', [0, 0]),
  ...series('RoundTripTime', 'nfm-eks-one', [900, 300, 1500]), ...series('DataTransferred', 'nfm-vpc-all', [3 * GB]),
};

beforeEach(() => {
  vi.mocked(ddb.getFlowsWindow).mockReset().mockResolvedValue(FLOWS);
  vi.mocked(ddb.getFlowsWindowPair).mockReset().mockResolvedValue({ current: hour(FLOWS), prior: hour(FLOWS, 0.5) });
  vi.mocked(ddb.getTopology).mockReset().mockResolvedValue({ generatedAt: '', edges: [],
    nodes: ['shop', 'obs', 'kube-system'].map((namespace) => ({ id: namespace, kind: 'pod', label: namespace, namespace })) });
  vi.mocked(ddb.getDns).mockReset().mockResolvedValue(DNS);
  vi.mocked(ddb.getCollectionStatus).mockReset().mockResolvedValue({ cycleTs: new Date(Date.now() - 100_000).toISOString(),
    stats: { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 3 } as never });
  vi.mocked(cw.getNfmMetrics).mockReset().mockResolvedValue(METRICS as never);
  vi.mocked(readAlarms).mockReset().mockResolvedValue({ alarms: [{ name: 'cpu', stateValue: 'OK' }], ok: true });
});

const read = (kind: AnalysisKind, question = '질문', more: { view?: object; focus?: string[]; deep?: boolean } = {}) =>
  readFigures({ kind, question, view: parseView(more.view ?? {}), focus: more.focus ?? [], deep: more.deep ?? false });
const shown = async (...args: Parameters<typeof read>): Promise<Figures> => {
  const { state, figures } = await read(...args);
  expect(state).toBe('shown');
  const keys = [...figures!.facts, ...figures!.tables.flatMap((t) => t.columns)].map((x) => x.labelKey)
    .concat(figures!.tables.map((t) => t.titleKey), figures!.notes.map((note) => note.key));
  expect(keys.filter((key) => !(key in en))).toEqual([]);
  return figures!;
};
const fact = (figures: Figures, label: string) => figures.facts.find((f) => f.labelKey.endsWith(label))?.value;
const windowOf = () => vi.mocked(ddb.getFlowsWindow).mock.calls[0][0];

describe('readFigures', () => {
  it('reliability: by number of retransmissions, with the range and the filters of the page', async () => {
    const figures = await shown('reliability', '재전송이 많은 대상', { view: { range: '3h', namespace: 'shop' } });
    expect(windowOf()).toBe(36);
    expect(figures).toMatchObject({ kind: 'reliability', period: '3h', namespace: 'shop', category: null,
      href: '/insights?tab=reliability&range=3h&namespace=shop', sources: ['dynamodb'] });
    expect(figures.tables[0].rows[0]).toEqual(['shop/api', 30, 15, 2 * GB]);
    expect(figures.tables[0].rows.map((r) => r[0])).toEqual(['shop/api', 'shop/web', 'obs/loki', 'shop/cart']);
    expect(figures.tables[1].rows).toEqual([['shop/cart', 4, 4 / 6, 6 * GB], ['shop/web', 4, 4 / 7, 7 * GB]]);
    expect(fact(figures, 'retransRate')).toBe(4);
    expect(fact(figures, 'breaches')).toBe(1);
  });

  it('the question goes before the filters of the page', async () => {
    const figures = await shown('reliability', '최근 24시간 obs 네임스페이스의 AZ 간 재전송', { view: { range: '15m', namespace: 'shop' } });
    expect(figures).toMatchObject({ period: '24h', namespace: 'obs', category: 'INTER_AZ' });
    expect(figures.tables[0].rows.map((r) => r[0])).toEqual(['obs/loki', 'shop/cart']);
  });

  it('attention: what the home page lists', async () => {
    vi.mocked(readAlarms).mockResolvedValue({ alarms: [{ name: 'cpu', stateValue: 'ALARM' }], ok: true });
    const figures = await shown('attention');
    expect(figures).toMatchObject({ period: 'hourPair', href: '/', sources: ['dynamodb', 'cloudwatch'] });
    expect(figures.tables[0].rows[0]).toMatchObject(['critical', 'cpu', [{ kind: 'alarm' }]]);
    expect(figures.tables[0].rows.map((r) => r[1])).toContain('shop/api');
    expect(figures.tables[0].total).toBe(fact(figures, 'items'));
    const filtered = await shown('attention', 'obs 네임스페이스의 문제');
    expect(filtered).toMatchObject({ namespace: 'obs', href: '/?namespace=obs' });
    expect(filtered.notes).toContainEqual({ key: 'home.attention.hidden', params: { n: expect.any(Number) } });
  });

  it('attention: says what was not checked, and nothing at all when the collection is late', async () => {
    vi.mocked(readAlarms).mockResolvedValue({ alarms: [], ok: false });
    expect((await shown('attention')).notes).toContainEqual({ key: 'home.attention.alertsFailed' });
    vi.mocked(ddb.getCollectionStatus).mockResolvedValue({ cycleTs: '2026-12-30T00:00:00Z', stats: null as never });
    expect(await read('attention')).toMatchObject({ state: 'none', figures: null });
  });

  it('latency: by path where there are values, otherwise by monitor for the last hour', async () => {
    const monitors = await shown('latency', '느린 경로', { view: { range: '3h', namespace: 'shop' } });
    expect(monitors).toMatchObject({ period: '1h', namespace: null, href: '/monitors', sources: ['cloudwatch'],
      notes: [{ key: 'chat.figures.noPathRtt' }] });
    expect(monitors.tables[0].rows).toEqual([['nfm-eks-one', 300, 900, 1500]]);
    expect((await read('latency', '최근 24시간 느린 경로')).state).toBe('none');
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([flow(web, api, 'ROUND_TRIP_TIME', 800)]);
    const paths = await shown('latency', '최근 24시간 느린 경로');
    expect(paths).toMatchObject({ period: '24h', href: '/insights?tab=latency&range=24h', notes: [] });
    expect(paths.tables[0].rows).toEqual([['shop/web → shop/api', 800]]);
  });

  it('cost: paths and categories, or namespaces when the question is about them', async () => {
    const figures = await shown('cost', 'AZ 간 비용이 높은 경로');
    expect(figures).toMatchObject({ category: 'INTER_AZ', href: '/cost?range=1h&category=INTER_AZ' });
    expect(figures.tables[0].rows[0][0]).toBe('shop/api ↔ shop/web');
    expect(figures.tables[1].rows).toEqual([['INTER_AZ', 3 * GB, expect.any(Number)]]);
    expect((await shown('cost', '네임스페이스별 비용')).tables[0].rows.map((r) => r[0])).toEqual(['shop', 'obs']);
  });

  it('changes: both periods; none when they cannot be compared', async () => {
    const figures = await shown('changes', '무엇이 달라졌나요?');
    expect(figures.href).toBe('/insights?tab=movers&range=1h');
    expect(figures.tables[0].rows[0]).toEqual(['shop/web', expect.closeTo(7 * GB), expect.closeTo(3.5 * GB), expect.closeTo(100)]);
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: FLOWS, prior: [] });
    expect((await read('changes')).state).toBe('none');
  });

  it('traffic: connections and targets, namespaces or categories', async () => {
    const figures = await shown('traffic');
    expect(figures.href).toBe('/network?range=1h');
    expect(fact(figures, 'total')).toBe(8 * GB);
    expect(figures.tables[0].rows[0]).toEqual(['shop/web', 'shop/cart', 5 * GB]);
    expect(figures.tables[1].rows[0]).toEqual(['shop/web', 7 * GB]);
    expect((await shown('traffic', '전송량이 많은 네임스페이스')).tables[1].rows).toEqual([['shop', 8 * GB], ['obs', 1 * GB]]);
    expect((await shown('traffic', '범주별 전송량')).tables[1].rows).toEqual([['INTRA_AZ', 5 * GB], ['INTER_AZ', 3 * GB]]);
  });

  it('a list that its page cuts off has no number of rows', async () => {
    const many = Array.from({ length: 9 }, (_, i) => flow(pod('shop', `job${i}`), api, 'DATA_TRANSFERRED', (i + 1) * GB));
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue(many);
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour(many), prior: hour(many, 0.5) });
    const totals = async (kind: AnalysisKind) => (await shown(kind)).tables.map((t) => [t.rows.length, t.total]);
    expect((await totals('changes'))[0]).toEqual([5, null]);
    expect((await totals('traffic'))[0]).toEqual([5, null]);
    expect((await totals('traffic'))[1]).toEqual([5, 10]);
  });

  it('workload: the target of a button or of the question', async () => {
    const figures = await shown('workload', '이 대상의 문제', { focus: ['shop/web'], deep: true });
    expect(figures).toMatchObject({ namespace: null, href: '/topology?range=1h&focus=shop%2Fweb' });
    const byId = await shown('workload', '이 대상의 문제', { focus: ['ns:/shop/web'], deep: true });
    expect(byId).toEqual(figures);
    expect(fact(figures, 'workload')).toMatchObject({ name: 'web' });
    // After a problem: the peers with errors, then those with the most traffic, each under its own title.
    expect(figures.tables.map((t) => [t.titleKey, ...t.rows.map((r) => [(r[0] as { name: string }).name, ...r.slice(1)])])).toEqual([
      ['chat.figures.t.peersErrors', ['api', 2 * GB, 30, 0], ['cart', 5 * GB, 0, 4]],
      ['chat.figures.t.peers', ['cart', 5 * GB, 0, 4], ['api', 2 * GB, 30, 0]]]);
    // The only peer is not listed twice.
    expect((await shown('workload', 'shop/api의 문제', { deep: true })).tables.map((t) => t.titleKey)).toEqual(['chat.figures.t.peersErrors']);
    const named = await shown('workload', 'cart는 누구와 통신하나요?');
    expect(named.tables[0].rows.map((r) => (r[0] as { name: string }).name)).toEqual(['web', 'loki']);
    expect(fact(await shown('workload', 'shop/api 상태'), 'workload')).toMatchObject({ name: 'api' });
    expect(fact(await shown('workload', 'web-0 상태'), 'workload')).toMatchObject({ name: 'web' });
    expect((await read('workload', '제일 바쁜 서비스')).state).toBe('none');
    expect((await read('workload', 'payment 상태')).state).toBe('none');
  });

  it('workload: one of several members has its own figures before those of its group', async () => {
    const more = { ...FLOWS[0], a: { ...FLOWS[0].a, podName: 'web-1' }, value: 3 * GB, edgeHash: 'more' };
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...FLOWS, more]);
    const alone = await shown('workload', 'shop/web 상태');
    expect(alone.notes).toEqual([]);
    const figures = await shown('workload', '문제', { focus: ['shop/web-1'], deep: true });
    expect(figures.facts).toEqual([
      { labelKey: 'chat.figures.f.workload', unit: 'text', value: 'web-1' },
      { labelKey: 'insights.reliability.colBytes', unit: 'bytes', value: 3 * GB },
      { labelKey: 'metric.RETRANSMISSIONS', unit: 'count', value: 0 },
      { labelKey: 'chat.figures.f.rate', unit: 'rate', value: 0 },
      { labelKey: 'metric.TIMEOUTS', unit: 'count', value: 0 },
      { labelKey: 'chat.figures.f.group', unit: 'card', value: fact(alone, 'workload') },
      { labelKey: 'chat.figures.f.members', unit: 'count', value: 2 },
      { labelKey: 'chat.figures.f.groupBytes', unit: 'bytes', value: fact(alone, 'colBytes') },
      { labelKey: 'chat.figures.f.groupRate', unit: 'rate', value: fact(alone, 'rate') },
    ]);
    expect(figures.notes).toEqual([{ key: 'chat.figures.groupPeers' }]);
  });

  it('workload: two targets are the link between them', async () => {
    const figures = await shown('workload', '둘 사이', { focus: ['shop/web', 'shop/api'], deep: true });
    expect(figures.tables[0]).toMatchObject({ total: 1, rows: [[{ name: 'api' }, 2 * GB, 30, 0]] });
    expect((await shown('workload', 'shop/api와 obs/loki의 통신')).tables[0]).toMatchObject({ total: 0, rows: [] });
  });

  it('dns: the last collection, by number of failures', async () => {
    const figures = await shown('dns');
    expect(figures).toMatchObject({ period: 'latest', href: '/insights?tab=dns' });
    expect(figures.tables[0].rows).toEqual([['shop/api-0', 42, 100, 0.42], ['shop/web-0', 1, 1, 1]]);
    expect((await read('dns', '어제 DNS 실패')).state).toBe('none');
    expect((await read('dns', '최근 24시간 DNS 실패')).state).toBe('none');
    vi.mocked(ddb.getDns).mockResolvedValue({ ...DNS, enabled: false });
    expect((await read('dns')).state).toBe('none');
  });

  it('collection: age, queries and monitors', async () => {
    const figures = await shown('collection');
    expect(figures).toMatchObject({ period: 'latest', href: '/monitors', notes: [{ key: 'chat.figures.overlap' }] });
    expect(fact(figures, 'queries')).toBe('60/60');
    expect(fact(figures, 'age')).toBeGreaterThanOrEqual(100);
    expect(figures.tables[0].rows).toEqual([['nfm-vpc-all', null, 3 * GB, 0, 0], ['nfm-eks-one', 0, 2 * GB, 0, 0]]);
  });

  it('answers the questions of the buttons, which name the period and both namespaces', async () => {
    const period = '비교 기간: 최근 1시간과 직전 1시간.';
    expect((await read('attention', `cpu의 원인을 분석해 주세요. ${period}`)).state).toBe('shown');
    expect((await read('collection', `nfm-eks-one의 원인을 분석해 주세요. ${period}`)).state).toBe('shown');
    vi.mocked(ddb.getTopology).mockResolvedValue({ generatedAt: '', edges: [],
      nodes: ['team-a', 'team-b'].map((namespace) => ({ id: namespace, kind: 'pod', label: namespace, namespace })) });
    const a = pod('team-a', 'x'), b = pod('team-b', 'yy');
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([flow(a, b, 'DATA_TRANSFERRED', GB)]);
    const link = await shown('workload', 'team-a/x, team-b/yy 통신', { focus: ['team-a/x', 'team-b/yy'] });
    expect(link.tables[0].rows).toEqual([[expect.objectContaining({ name: 'yy' }), GB, 0, 0]]);
  });

  it('none for another kind, an empty window and a period the pages do not have', async () => {
    expect(await read('none')).toMatchObject({ state: 'none' });
    expect((await read('reliability', '어제 재전송')).state).toBe('none');
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([]);
    for (const kind of ['reliability', 'cost', 'traffic'] as const) expect((await read(kind)).state, kind).toBe('none');
  });

  it('a failed or slow source is no reason to fail the answer', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(ddb.getFlowsWindow).mockRejectedValueOnce(new Error('throttled'));
    expect(await read('reliability')).toMatchObject({ state: 'error', figures: null });
    quiet.mockRestore();
    vi.useFakeTimers();
    vi.mocked(ddb.getFlowsWindow).mockReturnValue(new Promise(() => {}));
    const slow = read('reliability');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await slow).toMatchObject({ state: 'timeout', figures: null, ms: 10_000 });
    vi.useRealTimers();
  });
});
