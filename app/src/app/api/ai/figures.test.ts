import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as ddb from '@/lib/ddb';
import * as cw from '@/lib/cw-metrics';
import { countOnce } from '@/lib/count-once';
import { clusterNamer } from '@/lib/monitors';
import { readAlarms } from '@/lib/cw-alarms';
import { MAX_QUESTION } from '@/lib/chat/scope';
import { parseView, type AnalysisKind, type FigureKind, type Figures, type ReportQuery } from '@/lib/chat/types';
import { loadReport } from '@/lib/report/load';
import { parsePeriod } from '@/lib/report/period';
import { remoteLabel } from '@/lib/workload';
import type { Action, Pair, PeriodReport } from '@/lib/report/types';
import type { DestCategory, DnsAggregate, EndpointInfo, FlowEdge, MetricName } from '@/lib/types';
import en from '@/lib/i18n/translations/en.json';
import { readFigures } from './figures';

vi.mock('@/lib/ddb', async (original) => ({
  ...(await original<typeof ddb>()),
  cachedLens: (_key: string, compute: () => Promise<unknown>) => compute(),
  windowEnd: vi.fn(async () => Date.parse('2026-12-31T00:00:00Z')),
  getFlowsWindow: vi.fn(), getFlowsWindowPair: vi.fn(), getTopology: vi.fn(), getDns: vi.fn(),
  getCollectionStatus: vi.fn(), getCollectionHistory: vi.fn(async () => []),
  getCoverage: vi.fn(), getWorkloadInsights: vi.fn(),
}));
vi.mock('@/lib/report/load', () => ({ loadReport: vi.fn() }));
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

const read = (kind: FigureKind, question = '질문', more: { view?: object; focus?: string[]; deep?: boolean; exact?: boolean; report?: ReportQuery } = {}) =>
  readFigures({ kind, question, view: parseView(more.view ?? {}), focus: more.focus ?? [], deep: more.deep ?? false, exact: more.exact, report: more.report });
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

  it('latency: by path where there are values, otherwise by monitor', async () => {
    const monitors = await shown('latency', '느린 경로', { view: { range: '3h', namespace: 'shop' } });
    expect(monitors).toMatchObject({ period: '3h', namespace: null, href: '/insights?tab=latency&range=3h', sources: ['cloudwatch'],
      notes: [{ key: 'chat.figures.noPathRtt' }] });
    expect(monitors.tables[0].rows).toEqual([['nfm-eks-one', 300, 900, 1500]]);
    expect(vi.mocked(cw.getNfmMetrics).mock.calls).toEqual([[180, { periodSeconds: 300 }]]);
    expect(await shown('latency', '최근 24시간 느린 경로')).toMatchObject({ period: '24h', href: '/insights?tab=latency&range=24h' });
    expect(vi.mocked(cw.getNfmMetrics)).toHaveBeenLastCalledWith(1440, { periodSeconds: 3600 });
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([flow(web, api, 'ROUND_TRIP_TIME', 800)]);
    const paths = await shown('latency', '최근 24시간 느린 경로');
    expect(paths).toMatchObject({ period: '24h', href: '/insights?tab=latency&range=24h', notes: [] });
    expect(paths.tables[0].rows).toEqual([['shop/web → shop/api', 800]]);
  });

  it('cost: paths and categories, or namespaces when the question is about them', async () => {
    const figures = await shown('cost', 'AZ 간 비용이 높은 경로');
    expect(figures).toMatchObject({ category: 'INTER_AZ', href: '/cost?range=1h&category=INTER_AZ' });
    expect(figures.tables[0].rows[0][0]).toBe('shop/api ↔ shop/web');
    // For a month, as on the page: 3 GB in an hour at 0.01 USD a GB.
    expect(figures.tables[1].rows).toEqual([['INTER_AZ', 3 * GB, expect.closeTo(21.6)]]);
    expect((await shown('cost', '네임스페이스별 비용')).tables[0].rows.map((r) => r[0])).toEqual(['shop', 'obs']);
  });

  it('changes: both periods; none when they cannot be compared', async () => {
    const figures = await shown('changes', '무엇이 달라졌나요?');
    expect(figures.href).toBe('/insights?tab=movers&range=1h');
    expect(figures.tables[0].rows[0]).toEqual(['shop/web', expect.closeTo(7 * GB), expect.closeTo(3.5 * GB), expect.closeTo(100)]);
    expect(figures.tables.map((t) => t.titleKey.split('.').at(-1))).toEqual(['changedTraffic', 'changedRetrans', 'changedTimeouts']);
    const calm = FLOWS.filter((f) => f.metric !== 'TIMEOUTS');
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour(calm), prior: hour(calm, 0.5) });
    expect((await shown('changes')).tables).toHaveLength(2);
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
      ['chat.figures.t.peersErrors', ['api', 'danger', 2 * GB, 30, 0], ['cart', 'ok', 5 * GB, 0, 4]],
      ['chat.figures.t.peers', ['cart', 'ok', 5 * GB, 0, 4], ['api', 'danger', 2 * GB, 30, 0]]]);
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
      { labelKey: 'chat.figures.f.status', unit: 'status', value: 'ok' },
      { labelKey: 'insights.reliability.colBytes', unit: 'bytes', value: 3 * GB },
      { labelKey: 'metric.RETRANSMISSIONS', unit: 'count', value: 0 },
      { labelKey: 'chat.figures.f.rate', unit: 'rate', value: 0 },
      { labelKey: 'metric.TIMEOUTS', unit: 'count', value: 0 },
      { labelKey: 'chat.figures.f.timeoutRate', unit: 'rate', value: 0 },
      { labelKey: 'chat.figures.f.group', unit: 'card', value: fact(alone, 'workload') },
      { labelKey: 'chat.figures.f.members', unit: 'count', value: 2 },
      { labelKey: 'chat.figures.f.groupBytes', unit: 'bytes', value: fact(alone, 'colBytes') },
      { labelKey: 'chat.figures.f.groupRate', unit: 'rate', value: fact(alone, 'rate') },
    ]);
    expect(figures.notes).toEqual([{ key: 'chat.figures.groupPeers' }]);
  });

  it('workload: a server is found by the name that the pages show, its ID with its address', async () => {
    const node: EndpointInfo = { ip: '10.0.9.9', instanceId: 'i-0abc', az: 'a', vpcId: 'vpc-1' };
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...FLOWS, flow(node, web, 'DATA_TRANSFERRED', GB)]);
    const byId = await shown('workload', '문제', { focus: ['i-0abc'], deep: true });
    expect((await shown('workload', '문제', { focus: ['i-0abc (10.0.9.9)'], deep: true })).tables).toEqual(byId.tables);
    // Only the address may be left of it, for example after the flows lost the ID.
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...FLOWS, flow({ ...node, instanceId: undefined }, web, 'DATA_TRANSFERRED', GB)]);
    expect((await read('workload', '문제', { focus: ['i-0abc (10.0.9.9)'], deep: true })).state).toBe('shown');
  });

  it('workload: a server of a VPC without Pods has the figures of all its addresses', async () => {
    const at = (ip: string): EndpointInfo => ({ ip, instanceId: 'i-0abc', az: 'a', vpcId: 'vpc-9' });
    const far: EndpointInfo = { ip: '10.9.0.7', instanceId: 'i-0def', az: 'a', vpcId: 'vpc-9' };
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...FLOWS,
      ...[at('10.9.0.1'), at('10.9.0.2'), far].map((e, i) => ({ ...flow(e, web, 'DATA_TRANSFERRED', (i + 1) * GB), edgeHash: `e${i}` }))]);
    const figures = await shown('workload', '문제', { focus: ['i-0abc'], deep: true });
    expect([fact(figures, 'workload'), fact(figures, 'colBytes')]).toEqual(['i-0abc', 3 * GB]);
    // With one address the page shows it too, and the answer is the same.
    expect(fact(await shown('workload', '문제', { focus: ['i-0def (10.9.0.7)'], deep: true }), 'colBytes')).toBe(3 * GB);
  });

  it('workload: its pod means the pod, two of its pods have no figures', async () => {
    const more = { ...FLOWS[0], a: { ...FLOWS[0].a, podName: 'web-1' }, value: 3 * GB, edgeHash: 'more' };
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...FLOWS, more]);
    expect(fact(await shown('workload', 'shop/web의 web-1 Pod 상태'), 'f.workload')).toBe('web-1');
    expect((await read('workload', 'web-0과 web-1 사이의 통신')).state).toBe('none');
  });

  it('workload: a namespace that does not hold the name, or is not known, has no figures', async () => {
    expect((await read('workload', 'obs 네임스페이스의 cart 상태는?')).state).toBe('none');
    expect((await read('workload', 'pay 네임스페이스의 cart 상태는?')).state).toBe('none');
    expect((await read('reliability', 'pay 네임스페이스의 재전송은?')).state).toBe('none');
    expect((await read('workload', 'shop 네임스페이스의 cart 상태는?')).state).toBe('shown');
  });

  it('workload: a name with the word of a category', async () => {
    const db = pod('shop', 'cart-dynamodb');
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([flow(cart, db, 'DATA_TRANSFERRED', 5 * GB), flow(cart, db, 'RETRANSMISSIONS', 300)]);
    const figures = await shown('workload', 'shop/cart-dynamodb의 문제', { focus: ['shop/cart-dynamodb'], deep: true });
    expect([figures.category, fact(figures, 'RETRANSMISSIONS')]).toEqual([null, 300]);
  });

  it('says which filters were asked for, also where the values cannot follow them', async () => {
    const view = { range: '24h', namespace: 'shop', category: 'INTER_AZ', cluster: 'all' };
    expect((await shown('reliability', '최근 7일 obs 네임스페이스의 재전송', { view })).filters).toEqual({ ...view, range: '7d', namespace: 'obs' });
    expect((await shown('reliability', '모든 네임스페이스의 재전송', { view })).filters).toEqual({ ...view, namespace: 'all' });
    expect((await shown('latency', 'RTT', { view: { range: '24h' } }))).toMatchObject({ period: '24h', filters: { range: '24h', namespace: 'all', category: 'all' } });
    expect((await shown('dns', 'DNS 실패', { view }))).toMatchObject({ period: 'latest', namespace: null, filters: view });
    expect((await shown('workload', 'obs/loki의 상태', { view })).filters).toEqual(view);
  });

  it('workload: two targets are the link between them', async () => {
    const figures = await shown('workload', '둘 사이', { focus: ['shop/web', 'shop/api'], deep: true });
    expect(figures.tables[0]).toMatchObject({ total: 1, rows: [[{ name: 'api' }, 'danger', 2 * GB, 30, 0]] });
    expect((await shown('workload', 'shop/api와 obs/loki의 통신')).tables[0]).toMatchObject({ total: 0, rows: [] });
  });

  describe('workload: the same name in several clusters', () => {
    const inCluster = (vpcId: string, monitor: string, metric: MetricName, value: number) => ({
      ...flow({ ...cart, vpcId, ip: `${vpcId}-1` }, { ...api, vpcId, ip: `${vpcId}-2` }, metric, value), monitor });
    // The busy cluster is fine, the other one has the problem.
    const TWO = [inCluster('vpc-1', 'nfm-one', 'DATA_TRANSFERRED', 10 * GB), inCluster('vpc-2', 'nfm-two', 'DATA_TRANSFERRED', 2 * GB),
      inCluster('vpc-2', 'nfm-two', 'RETRANSMISSIONS', 400)];
    beforeEach(() => {
      vi.stubEnv('MONITORS', 'nfm-one=one,nfm-two=two');
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue(TWO);
      return () => vi.unstubAllEnvs();
    });

    it('adds them up like the home page and says which one has the problem', async () => {
      const figures = await shown('workload', '문제', { focus: ['shop/cart'], deep: true });
      expect(fact(figures, 'f.workload')).toEqual({ id: expect.any(String), name: 'cart', box: expect.objectContaining({ name: 'shop' }) });
      expect([fact(figures, 'colBytes'), fact(figures, 'RETRANSMISSIONS'), fact(figures, 'f.status')]).toEqual([12 * GB, 400, 'danger']);
      expect(figures.notes).toEqual([{ key: 'chat.figures.severalPlaces' }]);
      expect(figures.tables[0]).toMatchObject({ titleKey: 'chat.figures.t.places', rows: [
        [{ name: 'cart', cluster: 'two' }, 'danger', 2 * GB, 400, 0], [{ name: 'cart', cluster: 'one' }, 'ok', 10 * GB, 0, 0]] });
      expect(figures.tables[1]).toMatchObject({ titleKey: 'chat.figures.t.peersErrors',
        rows: [[{ name: 'api', cluster: 'two' }, 'danger', 2 * GB, 400, 0]] });
      expect(figures.href).toBe('/topology?range=1h&focus=ns%3Atwo%2Fshop%2Fcart');
      expect((await shown('workload', 'shop/cart의 통신 상대')).tables[0]).toEqual(figures.tables[0]);
    });

    it('a workload and one of its pods: the pod is meant', async () => {
      const figures = await shown('workload', 'shop/cart의 cart-9 Pod에서 재전송이 많은 이유는?', { deep: true });
      expect(fact(figures, 'colBytes')).toBe(12 * GB); // a pod that is not known, in both clusters
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue(TWO.map((f) => (f.a.vpcId === 'vpc-2' ? { ...f, a: { ...f.a, podName: 'cart-1' } } : f)));
      const one = await shown('workload', 'shop/cart의 cart-1 Pod에서 재전송이 많은 이유는?', { deep: true });
      expect(fact(one, 'f.workload')).toMatchObject({ name: 'cart', cluster: 'two' });
      expect([fact(one, 'colBytes'), fact(one, 'RETRANSMISSIONS')]).toEqual([2 * GB, 400]);
      expect(one.tables[0].rows).toMatchObject([[{ name: 'api', cluster: 'two' }, 'danger', 2 * GB, 400, 0]]);
    });

    it('a card of a cluster that this period does not have is not one of another cluster', async () => {
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue(TWO.slice(1));
      expect((await read('workload', '문제', { focus: ['ns:one/shop/cart'], deep: true })).state).toBe('none');
      vi.stubEnv('MONITORS', 'nfm-one=,nfm-two=two');
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue(TWO.slice(0, 1));
      const figures = await shown('workload', '문제', { focus: ['ns:one/shop/cart'], deep: true });
      expect(fact(figures, 'f.workload')).toMatchObject({ name: 'cart' });
      expect(figures.notes).toEqual([]);
    });

    it('a card of the map is that card only, with its cluster', async () => {
      const figures = await shown('workload', '문제', { focus: ['ns:one/shop/cart'], deep: true });
      expect(fact(figures, 'f.workload')).toMatchObject({ name: 'cart', cluster: 'one' });
      expect(fact(figures, 'RETRANSMISSIONS')).toBe(0);
      expect(figures.tables.map((t) => t.titleKey)).toEqual(['chat.figures.t.peers']);
      expect(figures.href).toBe('/topology?range=1h&focus=ns%3Aone%2Fshop%2Fcart');
    });

    it('also for a pod whose name is in both, and for the link between two of them', async () => {
      const second = TWO.map((f) => ({ ...f, a: { ...f.a, podName: 'cart-1' }, edgeHash: `${f.edgeHash}-1`, value: 1 }));
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...TWO, ...second]);
      const figures = await shown('workload', '문제', { focus: ['shop/cart-0'], deep: true });
      expect(figures.facts[0]).toMatchObject({ unit: 'text', value: 'cart-0' });
      expect(fact(figures, 'RETRANSMISSIONS')).toBe(400);
      expect(figures.tables[0].rows.map((r) => r[3])).toEqual([400, 0]);
      const link = await shown('workload', '둘 사이', { focus: ['shop/cart', 'shop/api'], deep: true });
      expect(link.tables.at(-1)!.rows).toHaveLength(2);
    });

    it('traffic between them counts once', async () => {
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...TWO, { ...flow({ ...cart, vpcId: 'vpc-1', ip: 'vpc-1-1' },
        { ...cart, vpcId: 'vpc-2', ip: 'vpc-2-1' }, 'DATA_TRANSFERRED', GB), monitor: 'nfm-other' }]);
      const figures = await shown('workload', '문제', { focus: ['shop/cart'], deep: true });
      expect(fact(figures, 'colBytes')).toBe(13 * GB);
      expect(fact(figures, 'f.inside')).toBe(GB);
      expect(figures.tables.at(-1)!.rows.every((r) => (r[0] as { name: string }).name === 'api')).toBe(true);
    });

    it('a name in two namespaces has no figures: which one is meant is not known', async () => {
      vi.mocked(ddb.getFlowsWindow).mockResolvedValue([flow(pod('shop', 'api'), web, 'DATA_TRANSFERRED', GB), flow(pod('obs', 'api'), log, 'DATA_TRANSFERRED', 2 * GB)]);
      expect((await read('workload', 'api의 통신 상대')).state).toBe('none');
      expect((await read('workload', '문제', { focus: ['api'], deep: true })).state).toBe('none');
      expect(fact(await shown('workload', 'api의 통신 상대', { view: { namespace: 'shop' } }), 'f.workload')).toMatchObject({ box: { name: 'shop' } });
    });
  });

  it('workload: traffic between the members counts, as on the home page', async () => {
    const kafka = (i: number): EndpointInfo => ({ ...pod('data', 'kafka'), podName: `kafka-${i}`, ip: `10.0.1.${i}` });
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([flow(kafka(0), kafka(1), 'DATA_TRANSFERRED', 10 * GB),
      flow(kafka(0), kafka(1), 'RETRANSMISSIONS', 500), flow(kafka(0), kafka(1), 'TIMEOUTS', 7), flow(kafka(0), web, 'DATA_TRANSFERRED', GB)]);
    const figures = await shown('workload', '문제', { focus: ['data/kafka'], deep: true });
    expect(figures.facts.slice(1)).toEqual([
      { labelKey: 'chat.figures.f.status', unit: 'status', value: 'danger' },
      { labelKey: 'insights.reliability.colBytes', unit: 'bytes', value: 11 * GB },
      { labelKey: 'metric.RETRANSMISSIONS', unit: 'count', value: 500 },
      { labelKey: 'chat.figures.f.rate', unit: 'rate', value: 500 / 11 },
      { labelKey: 'metric.TIMEOUTS', unit: 'count', value: 7 },
      { labelKey: 'chat.figures.f.timeoutRate', unit: 'rate', value: 7 / 11 },
      { labelKey: 'chat.figures.f.inside', unit: 'bytes', value: 10 * GB },
      { labelKey: 'chat.figures.f.insideRetrans', unit: 'count', value: 500 },
      { labelKey: 'chat.figures.f.insideTimeouts', unit: 'count', value: 7 },
    ]);
    const one = await shown('workload', '문제', { focus: ['data/kafka-0'], deep: true });
    expect(fact(one, 'RETRANSMISSIONS')).toBe(500);
    expect(fact(one, 'groupBytes')).toBe(11 * GB);
  });

  it('workload: with the category of the page', async () => {
    const figures = await shown('workload', '문제', { focus: ['ns:/shop/web'], view: { category: 'INTER_AZ' }, deep: true });
    expect(figures).toMatchObject({ category: 'INTER_AZ', namespace: null, href: '/topology?range=1h&category=INTER_AZ&focus=shop%2Fweb' });
    expect(fact(figures, 'colBytes')).toBe(2 * GB);
  });

  it('workload: judged like the map, which wants more traffic over a longer period', async () => {
    const small = [flow(web, api, 'DATA_TRANSFERRED', 0.05 * GB), flow(web, api, 'RETRANSMISSIONS', 50)];
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue(small);
    expect(fact(await shown('workload', 'shop/web 상태'), 'f.status')).toBe('danger');
    expect(fact(await shown('workload', '최근 24시간 shop/web 상태'), 'f.status')).toBe('ok');
  });

  it('workload: a word such as "IP" is not the card of the unnamed addresses', async () => {
    const [one, two] = ['10.0.9.8', '10.0.9.9'].map((ip): EndpointInfo => ({ ip, vpcId: 'vpc-1', az: 'a' }));
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...FLOWS, flow(web, one, 'DATA_TRANSFERRED', GB), flow(cart, two, 'DATA_TRANSFERRED', 2 * GB)]);
    expect((await read('workload', '이 Pod의 IP와 통신 상대를 알려줘')).state).toBe('none');
    const address = await shown('workload', 'IP 10.0.9.8의 통신 상대는?');
    expect(fact(address, 'f.workload')).toBe('10.0.9.8');
    expect(fact(address, 'colBytes')).toBe(GB);
  });

  it('workload: a pod that is not among the listed members has only the figures of its group, and that is said', async () => {
    const many = Array.from({ length: 51 }, (_, i) => flow({ ...web, podName: `web-${i}`, ip: `10.1.0.${i}` }, api, 'DATA_TRANSFERRED', (60 - i) * 1e6));
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue(many);
    const figures = await shown('workload', '문제', { focus: ['shop/web-50'], deep: true });
    expect(figures.facts[0]).toMatchObject({ unit: 'card', value: { name: 'web' } });
    expect(figures.notes).toEqual([{ key: 'chat.figures.groupOnly' }]);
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
    // The values of the monitors are sums of an hour, not of the last collection.
    expect(figures.tables[0]).toMatchObject({ titleKey: 'chat.figures.t.monitorsHour',
      rows: [['nfm-vpc-all', null, 3 * GB, 0, 0], ['nfm-eks-one', 0, 2 * GB, 0, 0]] });
  });

  it('collection: a degraded monitor is never cut off', async () => {
    const quiet = Array.from({ length: 7 }, (_, i) => `nfm-${i}`);
    vi.mocked(cw.getNfmMetrics).mockResolvedValue(Object.assign({}, ...quiet.map((name, i) => ({
      ...series('DataTransferred', name, [(9 - i) * GB]), ...series('HealthIndicator', name, [i === 6 ? 1 : 0]) }))) as never);
    const [monitors] = (await shown('collection')).tables;
    expect(monitors.rows[0].slice(0, 2)).toEqual(['nfm-6', 1]);
    expect(monitors.total).toBe(7);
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
    expect(link.tables[0].rows).toEqual([[expect.objectContaining({ name: 'yy' }), 'ok', GB, 0, 0]]);
  });

  it('a period that the pages do not have is answered with a longer one, and that is said', async () => {
    const figures = await shown('reliability', '최근 3일 재전송이 많은 서비스');
    expect(figures).toMatchObject({ period: '7d', notes: [{ key: 'chat.figures.wider' }] });
    expect((await shown('cost', '최근 6시간 비용')).notes[0]).toEqual({ key: 'chat.figures.wider' });
    expect((await shown('reliability', '최근 7일 재전송이 많은 서비스')).notes).toEqual([]);
    expect((await read('reliability', '어젯밤 재전송이 많은 서비스')).state).toBe('none');
  });

  it('what cannot be filtered by namespace has no figures for a question about one', async () => {
    expect((await read('dns', 'kube-system 네임스페이스의 DNS 실패')).state).toBe('none');
    expect((await read('collection', 'kube-system은 수집되고 있나요?')).state).toBe('none');
    expect((await read('latency', 'kube-system의 느린 경로')).state).toBe('none');
    expect((await read('traffic', 'shop의 전송량이 많은 Pod는?')).state).toBe('none');
    // The filter of the page is no part of the question.
    expect((await read('dns', 'DNS 실패가 많은 곳', { view: { namespace: 'shop' } })).state).toBe('shown');
    // Two namespaces, or a word that can be one: the names of the targets count.
    expect(fact(await shown('workload', 'shop의 cart 상태', { view: { namespace: 'obs' } }), 'f.workload')).toMatchObject({ name: 'cart' });
  });

  it('none for a pasted log', async () => {
    expect((await read('reliability', `재전송 분석: ${'x'.repeat(MAX_QUESTION)}`, {})).state).toBe('none');
    expect(ddb.getTopology).not.toHaveBeenCalled();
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

  it('starts no more reads after the time is over or the question was stopped', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    let finish = () => {};
    const held = () => vi.mocked(ddb.getTopology).mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ generatedAt: '', edges: [], nodes: [] });
    }));
    vi.useFakeTimers();
    held();
    const slow = read('reliability');
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await slow).state).toBe('timeout');
    finish();
    await vi.advanceTimersByTimeAsync(10);
    vi.useRealTimers();

    held();
    const stop = new AbortController();
    const stopped = readFigures({ kind: 'reliability', question: 'q', view: parseView({}), focus: [], deep: false, signal: stop.signal });
    await vi.waitFor(() => expect(ddb.getTopology).toHaveBeenCalledTimes(2));
    stop.abort();
    await stopped;
    finish();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(ddb.getFlowsWindow).not.toHaveBeenCalled();
    expect(quiet).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});

describe('figures that only the button of a page asks for', () => {
  it('take the filters of the page as they are, whatever words the question has', async () => {
    const view = { range: '3h', namespace: 'shop' };
    const text = '2026-12-01부터 24시간 obs 네임스페이스';
    for (const kind of ['map', 'traffic'] as const) {
      const figures = await shown(kind, text, { view, exact: true });
      expect(figures).toMatchObject({ kind, period: '3h', namespace: 'shop', filters: view });
    }
    // The name of a monitor is not a filter.
    expect((await shown('collection', 'nfm-vpc-all 모니터', { view, exact: true })).tables[0].rows).toHaveLength(2);
    expect((await read('traffic', text, { view })).state).toBe('none');
  });

  it('map: the links that the topology calls a problem, then those with the most traffic', async () => {
    const figures = await shown('map', '지도', { view: { namespace: 'shop' } });
    expect(figures.href).toBe('/topology?range=1h&namespace=shop');
    expect([fact(figures, 'cards'), fact(figures, 'links'), fact(figures, 'criticalLinks'), fact(figures, 'warnLinks')]).toEqual([4, 3, 1, 0]);
    expect(figures.tables.map((t) => t.titleKey)).toEqual(['chat.figures.t.problemLinks', 'chat.figures.t.busyLinks']);
    expect(figures.tables[0].rows).toHaveLength(1);
    expect(new Set(figures.tables[0].rows[0].slice(0, 2).map((c) => (c as { name: string }).name))).toEqual(new Set(['web', 'api']));
    expect(figures.tables[0].rows[0].slice(2)).toEqual(['danger', 2 * GB, 30, 0]);
    expect(figures.tables[1].rows.map((r) => r[3])).toEqual([5 * GB, 2 * GB, GB]);
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([]);
    expect((await read('map')).state).toBe('none');
  });

  it('anomalies: the rows of the page with its thresholds', async () => {
    const figures = await shown('anomalies', '이상 징후', { view: { retrans: 14, timeout: 5, sigma: 3 } });
    expect(figures.href).toBe('/anomalies?range=1h');
    // 15 per GB of shop/api is above the limit of the settings, 4.3 of shop/web is not.
    const rates = figures.tables[0].rows.filter((r) => (r[2] as { kind: string }).kind === 'retrans');
    expect(rates).toEqual([[expect.any(String), 'shop/api', { kind: 'retrans', metric: 'RETRANSMISSIONS', value: expect.closeTo(15), baseline: 14 }]]);
    // The page has one row per target, whatever the number of its signals; the table has the signals.
    expect(fact(figures, 'critical')! as number + (fact(figures, 'warnings') as number)).toBe(new Set(figures.tables[0].rows.map((r) => r[1])).size);
  });

  it('anomalies: counts a target with several signals once, as the page does', async () => {
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour([...FLOWS, flow(web, api, 'TIMEOUTS', 90)]), prior: hour(FLOWS) });
    const figures = await shown('anomalies');
    const names = figures.tables[0].rows.map((r) => r[1]);
    expect(names.length).toBeGreaterThan(new Set(names).size);
    expect(fact(figures, 'critical')! as number + (fact(figures, 'warnings') as number)).toBe(new Set(names).size);
  });

  it('anomalies: nothing found is an answer, but not when nothing was compared', async () => {
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour([FLOWS[2]]), prior: hour([FLOWS[2]]) });
    const calm = await shown('anomalies');
    expect(calm.tables[0]).toMatchObject({ total: 0, rows: [] });
    expect(calm.notes).toEqual([]);
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour([FLOWS[2]]), prior: [] });
    const unchecked = await shown('anomalies');
    expect(unchecked).toMatchObject({ tables: [], facts: [], notes: [{ key: 'common.insufficientPrior' }] });
  });

  it('agents: the instances without the tag or the policy', async () => {
    vi.mocked(ddb.getCoverage).mockResolvedValue({ eksNodeCount: 7, standalone: [
      { instanceId: 'i-1', tagged: true, policyAttached: true, roleName: 'one' }, { instanceId: 'i-2', tagged: true, policyAttached: false }] });
    const figures = await shown('agents');
    expect(figures).toMatchObject({ period: 'latest', namespace: null, category: null, href: '/agents' });
    expect([fact(figures, 'eksNodes'), fact(figures, 'standaloneAgents'), fact(figures, 'tagged'), fact(figures, 'policies')]).toEqual([7, 2, 2, 1]);
    expect(figures.tables[0]).toMatchObject({ total: 1, rows: [['i-2', 1, 0, null]] });
    vi.mocked(ddb.getCoverage).mockResolvedValue(null);
    expect((await read('agents')).state).toBe('none');
  });

  it('contributors: the first rows of each metric in the chosen category', async () => {
    vi.mocked(ddb.getWorkloadInsights).mockResolvedValue({ cycleTs: '2026-12-31T00:00:00Z', rows: [
      { metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', rows: [{ localSubnetId: 'subnet-a', localAz: 'a', value: 5 }, { localSubnetId: 'subnet-b', value: 9,
        remoteIdentifier: 'arn:aws:elasticloadbalancing:ap-northeast-2:1:loadbalancer/app/shop-alb/50dc' }] },
      { metric: 'DATA_TRANSFERRED', category: 'INTRA_AZ', rows: [{ localSubnetId: 'subnet-c', value: 99 }] },
      { metric: 'TIMEOUTS', category: 'INTER_AZ', rows: [] }] });
    const figures = await shown('contributors', '기여자', { view: { category: 'INTER_AZ', namespace: 'shop' } });
    expect(figures).toMatchObject({ period: 'latest', namespace: null, category: 'INTER_AZ', href: '/workload' });
    expect(figures.tables).toHaveLength(1);
    expect(figures.tables[0].rows).toEqual([['INTER_AZ', 'subnet-b', null, remoteLabel('arn:aws:elasticloadbalancing:ap-northeast-2:1:loadbalancer/app/shop-alb/50dc'), 9], ['INTER_AZ', 'subnet-a', 'a', null, 5]]);
    expect((await shown('contributors')).tables[0].rows[0][1]).toBe('subnet-c');
    vi.mocked(ddb.getWorkloadInsights).mockResolvedValue(null);
    expect((await read('contributors')).state).toBe('none');
  });

  it('scorecard: the monitors from the worst on, then the services', async () => {
    const figures = await shown('scorecard');
    expect(figures).toMatchObject({ href: '/insights?tab=scorecard&range=1h', sources: ['dynamodb', 'cloudwatch'] });
    expect(fact(figures, 'availability')).toBe(1);
    expect(figures.tables[0].rows[0]).toEqual(['nfm-eks-one', expect.any(Number), expect.stringMatching(/ok|warn|danger/), 1, 4, 0.5]);
    expect(figures.tables[1].rows[0][0]).toBe('shop/api');
  });

  it('collection: the monitor whose page is open comes first', async () => {
    vi.mocked(cw.getNfmMetrics).mockResolvedValue({ ...METRICS, ...series('HealthIndicator', 'nfm-vpc-all', [1]) } as never);
    const first = async (focus: string[]) => (await shown('collection', '상태', { focus })).tables[0].rows[0][0];
    expect(await first([])).toBe('nfm-vpc-all');
    expect(await first(['nfm-eks-one'])).toBe('nfm-eks-one');
  });

  describe('report', () => {
    const counts = (bytes: number, retransmissions = 0, timeouts = 0) => ({ bytes, retransmissions, timeouts });
    const ends = (a: string, b: string) => ({ a, b, addresses: 0 });
    const pair = (over: Partial<Pair>): Pair => ({ ...ends('w:shop/web', 'w:shop/api'), current: counts(4 * GB, 90), prior: counts(2 * GB),
      usd: { current: 2, prior: 1 }, billedCategory: 'INTER_AZ', billedBytes: 4 * GB, ...over });
    const action = (over: Partial<Action>): Action => ({ ...ends('w:shop/web', 'w:shop/api'), current: counts(4 * GB, 90), prior: counts(2 * GB),
      kinds: ['retransmissions'], severity: 'critical', ended: false, badDays: 3, first: 1, last: 2, sinceBefore: true, retransRate: 22.5,
      timeoutRate: null, pods: 0, usd: { current: 2, prior: 1 }, ...over });
    const NOW = Date.parse('2026-12-31T03:00:00Z');
    const report = (over: Partial<PeriodReport> = {}): PeriodReport => ({
      period: parsePeriod({ type: 'week', from: '2026-12-21' }, NOW), namespace: null, cluster: null, madeAt: NOW,
      coverage: { buckets: { current: { received: 1008, expected: 2016 }, prior: { received: 2016, expected: 2016 } }, gaps: [], gapCount: 0, monitors: [] },
      daily: { days: { current: [], prior: [] }, totals: { current: counts(9 * GB, 90, 9), prior: counts(6 * GB, 9, 9) },
        categories: [{ category: 'INTER_AZ', current: counts(9 * GB), prior: counts(3 * GB) }] },
      namespaces: null, pairs: { traffic: [pair({})], retransmissions: [], timeouts: [], cost: [], count: 40 },
      actions: { problems: [action({})], problemCount: 14, changes: [action({ severity: 'info', kinds: ['surge'] })], changeCount: 1 },
      cloudwatch: null, ...over,
    });
    beforeEach(() => { vi.mocked(loadReport).mockReset().mockResolvedValue(report()); });

    it('has the values of the report on the screen', async () => {
      const figures = await shown('report', '리포트', { report: { type: 'week', from: '2026-12-21', ns: 'shop' } });
      expect(vi.mocked(loadReport).mock.calls[0]).toEqual([expect.objectContaining({ type: 'week', from: '2026-12-21', to: '2026-12-27' }), 'shop', null]);
      expect(figures).toMatchObject({ period: { from: '2026-12-21', to: '2026-12-27' }, category: null, sources: ['athena'],
        href: '/reports?type=week&from=2026-12-21' });
      expect([fact(figures, 'received'), fact(figures, 'total'), fact(figures, 'totalChange'), fact(figures, 'RETRANSMISSIONS'), fact(figures, 'f.rate')])
        .toEqual([0.5, 9 * GB, expect.closeTo(50), 90, 10]);
      expect(fact(figures, 'costChange')).toBeCloseTo(200);
      expect(figures.tables[0]).toMatchObject({ total: 14, rows: [[ends('w:shop/web', 'w:shop/api'), 'critical', 4 * GB, 90, 0, 3]] });
      expect(figures.tables[1].rows).toEqual([[ends('w:shop/web', 'w:shop/api'), 4 * GB, 2 * GB, expect.closeTo(100), 2]]);
      expect(figures.tables[2]).toMatchObject({ total: 40, rows: [[ends('w:shop/web', 'w:shop/api'), 4 * GB, expect.closeTo(100), 2]] });
      expect(figures.notes).toEqual([{ key: 'chat.figures.gaps' }]);
    });

    it('links to the namespace and to chosen days, and compares months by their daily mean', async () => {
      const month = parsePeriod({ type: 'month', from: '2026-11-01' }, NOW);
      vi.mocked(loadReport).mockResolvedValue(report({ period: month, namespace: 'shop', coverage: null }));
      const figures = await shown('report', '리포트', { report: { type: 'month', from: '2026-11-01', ns: 'shop' } });
      expect(figures).toMatchObject({ namespace: 'shop', href: '/reports?type=month&from=2026-11-01&ns=shop' });
      expect(fact(figures, 'totalChange')).toBeCloseTo((9 / (6 * 30 / 31) - 1) * 100);
      expect(figures.notes).toEqual([{ key: 'chat.figures.partial' }, { key: 'report.note.daily' }]);
      vi.mocked(loadReport).mockResolvedValue(report({ period: parsePeriod({ type: 'custom', from: '2026-12-01', to: '2026-12-03' }, NOW) }));
      expect((await shown('report', '리포트', { report: { type: 'custom', from: '2026-12-01', to: '2026-12-03' } })).href)
        .toBe('/reports?type=custom&from=2026-12-01&to=2026-12-03');
    });

    it('is that of one cluster when the page shows one', async () => {
      vi.stubEnv('MONITORS', 'nfm-eks-blue=blue,nfm-eks-green=green');
      const buckets = { current: { received: 1000, expected: 2016 }, prior: { received: 0, expected: 2016 } };
      vi.mocked(loadReport).mockResolvedValue(report({ cluster: 'blue', coverage: { buckets, gaps: [], gapCount: 0, monitors: [], lacking: ['blue'] } }));
      const asked = { report: { type: 'week', from: '2026-12-21', cluster: 'blue' } };
      expect(await shown('report', '리포트', asked)).toMatchObject({ cluster: 'blue', href: '/reports?type=week&from=2026-12-21&cluster=blue',
        notes: [{ key: 'chat.figures.gaps' }, { key: 'report.lackingOne' }] });
      expect(vi.mocked(loadReport).mock.calls[0][2]).toBe('blue');
      // All of them, of which one was not collected all the time.
      vi.mocked(loadReport).mockResolvedValue(report({ coverage: { buckets, gaps: [], gapCount: 0, monitors: [], lacking: ['green'] } }));
      expect(await shown('report', '리포트', { report: { type: 'week', from: '2026-12-21' } })).toMatchObject({ cluster: null,
        notes: [{ key: 'chat.figures.gaps' }, { key: 'report.lacking', params: { names: 'green' } }] });
      // Nothing was collected: no zeros.
      vi.mocked(loadReport).mockResolvedValue(report({ cluster: 'blue',
        coverage: { buckets: { ...buckets, current: { received: 0, expected: 2016 } }, gaps: [], gapCount: 0, monitors: [] } }));
      expect((await read('report', '리포트', asked)).state).toBe('none');
      vi.unstubAllEnvs();
    });

    it('a part that was not read is no zero, and a wrong period has no figures', async () => {
      vi.mocked(loadReport).mockResolvedValue(report({ actions: null, pairs: null }));
      const figures = await shown('report', '리포트', { report: { type: 'week' } });
      expect(figures.tables).toEqual([]);
      expect(figures.notes).toContainEqual({ key: 'chat.figures.partial' });
      vi.mocked(loadReport).mockResolvedValue(report({ daily: null }));
      expect((await read('report', '리포트', { report: { type: 'week' } })).state).toBe('none');
      vi.spyOn(console, 'error').mockImplementationOnce(() => {});
      expect((await read('report', '리포트', { report: { type: 'week', from: '2026-12-22' } })).state).toBe('error');
    });

    it('gets more time than the other figures, since Athena needs it', async () => {
      vi.useFakeTimers();
      try {
        vi.mocked(loadReport).mockImplementation(() => new Promise(() => {}));
        const slow = read('report', '리포트', { report: { type: 'week' } });
        const early = vi.fn();
        void slow.then(early);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(early).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(20_000);
        expect((await slow).state).toBe('timeout');
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe('with several clusters', () => {
  const inCluster = (f: FlowEdge, monitor: string) => ({ ...f, monitor });
  const own = [flow(web, api, 'DATA_TRANSFERRED', 2 * GB), flow(web, api, 'RETRANSMISSIONS', 30)].map((f) => inCluster(f, 'nfm-eks-one'));
  const others = [flow(cart, log, 'DATA_TRANSFERRED', GB), flow(cart, log, 'RETRANSMISSIONS', 90)].map((f) => inCluster(f, 'nfm-eks-two'));
  /** As the windows of ddb.ts come. */
  const named = (flows: FlowEdge[]) => countOnce(flows, clusterNamer(process.env.MONITORS));
  const asked = (fn: unknown) => vi.mocked(fn as typeof ddb.getFlowsWindow).mock.calls.map(([, options]) => options?.cluster ?? 'all');
  beforeEach(() => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two');
    vi.mocked(ddb.getFlowsWindow).mockImplementation(async (_, options) =>
      [...own, ...others].filter((f) => !options?.cluster || options.cluster === 'all' || f.monitor === `nfm-eks-${options.cluster}`));
    vi.mocked(cw.getNfmMetrics).mockResolvedValue({ ...series('DataTransferred', 'nfm-eks-one', [GB]), ...series('HealthIndicator', 'nfm-eks-one', [0]),
      ...series('DataTransferred', 'nfm-eks-two', [2 * GB]), ...series('HealthIndicator', 'nfm-eks-two', [1]) } as never);
    return () => vi.unstubAllEnvs();
  });

  it('the pages are read with the cluster of the page or of the question, and the figures say which one it is', async () => {
    const figures = await shown('reliability', '재전송이 많은 대상', { view: { cluster: 'one' } });
    expect(figures).toMatchObject({ cluster: 'one', filters: { cluster: 'one' }, href: '/insights?tab=reliability&range=1h&cluster=one' });
    expect(new Set(asked(ddb.getFlowsWindow))).toEqual(new Set(['one']));
    const named = await shown('reliability', 'two 클러스터에서 재전송이 많은 대상', { view: { cluster: 'one' } });
    expect(named).toMatchObject({ cluster: 'two', filters: { cluster: 'two' } });
    expect(named.tables[0].rows[0][0]).toBe('obs/loki');
    // The page has a cluster chosen, so the link has to say that the figures are about all of them.
    expect(await shown('reliability', '모든 클러스터의 재전송', { view: { cluster: 'one' } }))
      .toMatchObject({ cluster: null, href: '/insights?tab=reliability&range=1h&cluster=all' });
    expect((await read('reliability', 'three 클러스터의 재전송')).state).toBe('none');
  });

  it('a cluster that is not collected has no figures, whoever names it', async () => {
    for (const exact of [true, false]) {
      for (const kind of ['attention', 'collection', 'map'] as const) {
        expect((await read(kind, '문제', { view: { cluster: 'gone' }, exact })).state).toBe('none');
      }
    }
  });

  it('attention: the list of that cluster, and what was not checked', async () => {
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: named(hour([...own, ...others])), prior: named(hour(own)) });
    const figures = await shown('attention', '문제', { view: { cluster: 'one' } });
    expect(figures).toMatchObject({ cluster: 'one', href: '/?cluster=one' });
    expect(figures.tables[0].rows.map((r) => r[1]).sort()).toEqual(['shop/api', 'shop/web']);
    expect(figures.notes).toContainEqual({ key: 'home.attention.hidden', params: { n: expect.any(Number) } });
    const all = await shown('attention');
    expect(all.tables[0].rows.map((r) => r[1])).toEqual(expect.arrayContaining(['shop/api@one', 'nfm-eks-two']));
    expect(all.notes).toContainEqual({ key: 'home.attention.lacking', params: { names: 'two' } });
  });

  it('attention: a cluster without data is not called clear', async () => {
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour(own), prior: hour(own) });
    vi.mocked(cw.getNfmMetrics).mockResolvedValue({});
    const silent = await shown('attention', '문제', { view: { cluster: 'two' } });
    expect(silent).toMatchObject({ cluster: 'two', facts: [], tables: [] });
    expect(silent.notes).toContainEqual({ key: 'home.attention.silent' });
    expect((await shown('attention')).notes).toContainEqual({ key: 'home.attention.silentIn', params: { names: 'two' } });
  });

  it('workload: a name is found with and without its cluster', async () => {
    const both = [...own, ...own.map((f) => inCluster({ ...f, value: f.value * 3 }, 'nfm-eks-two'))];
    vi.mocked(ddb.getFlowsWindow).mockImplementation(async (_, options) =>
      both.filter((f) => !options?.cluster || options.cluster === 'all' || f.monitor === `nfm-eks-${options.cluster}`));
    const bytes = async (...args: Parameters<typeof shown>) => fact(await shown(...args), 'colBytes');
    for (const focus of [['shop/api@one'], undefined]) {
      const figures = await shown('workload', 'shop/api@one의 통신 상대', { focus });
      expect([figures.cluster, fact(figures, 'colBytes'), figures.notes]).toEqual(['one', 2 * GB, []]);
      expect(figures.href).toContain('cluster=one');
    }
    // The button of an anomaly or an incident: the target says where it is, whatever the page has chosen.
    expect(await bytes('workload', '원인', { focus: ['shop/api@two'], view: { cluster: 'one' }, exact: true })).toBe(6 * GB);
    expect(await bytes('workload', '통신 상대', { focus: ['shop/api'], view: { cluster: 'two' } })).toBe(6 * GB);
    expect(await bytes('workload', 'shop/api의 통신 상대')).toBe(8 * GB);
    expect(fact(await shown('workload', 'shop/api-0@one의 통신 상대'), 'f.workload')).toMatchObject({ name: 'api' });
    // Two targets of two clusters are no filter, but both of them are known.
    expect((await shown('workload', 'shop/api@one, shop/web@two', { focus: ['shop/api@one', 'shop/web@two'] })).cluster).toBeNull();
  });

  it('map: names every workload with its cluster', async () => {
    const [problems] = (await shown('map')).tables;
    expect(problems.rows.flatMap((r) => r.slice(0, 2)).map((c) => (c as { cluster?: string }).cluster).sort()).toEqual(['one', 'one', 'two', 'two']);
    const one = await shown('map', '지도', { view: { cluster: 'one' }, exact: true });
    expect(one).toMatchObject({ cluster: 'one', href: '/topology?range=1h&cluster=one' });
    expect(one.tables[0].rows[0][0]).not.toHaveProperty('cluster');
  });

  it('dns: the chosen cluster, and all of them side by side', async () => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two,nfm-eks-quiet=quiet');
    const source = { latencyP50: 0, latencyP95: 0, latencySampleCount: 0, failRate: 0.5, count: 9 };
    const bySource = { coredns: { ...source, failRate: 0, count: 0 }, resolver: source };
    const items: Record<string, DnsAggregate | undefined> = {
      all: { ...DNS, clusters: ['one', 'quiet'], byCluster: [
        { cluster: 'one', source: 'resolver', count: 9, failRate: 0.5, p95: null }, { cluster: 'quiet', source: 'resolver', count: 0, failRate: null, p95: null },
        { cluster: null, source: 'resolver', count: 4, failRate: 0, p95: null }] },
      one: { ...DNS, latency: { p50: 0, p90: 0, p95: 0, max: 0, count: 0 }, bySource },
      quiet: { ...DNS, enabled: false, failures: [], topDomains: [], minutes: 16 },
    };
    vi.mocked(ddb.getDns).mockImplementation(async (cluster = 'all') => items[cluster] ?? null);
    const one = await shown('dns', 'DNS', { view: { cluster: 'one' } });
    expect(one).toMatchObject({ cluster: 'one', notes: [{ key: 'dns.resolverOnly' }], href: '/insights?tab=dns&cluster=one' });
    // CoreDNS has no failure rate without a query, and the Resolver log no response time.
    expect(one.facts.map((f) => f.labelKey)).toEqual(['chat.figures.f.collected', 'chat.figures.f.resolverFailRate']);
    expect(await shown('dns', 'DNS', { view: { cluster: 'two' } })).toMatchObject({ cluster: 'two', facts: [], tables: [], notes: [{ key: 'dns.notCollected' }] });
    expect(await shown('dns', 'DNS', { view: { cluster: 'quiet' } })).toMatchObject({ cluster: 'quiet', tables: [], notes: [{ key: 'dns.noQueries', params: { minutes: 16 } }] });
    const all = await shown('dns');
    expect(all.notes).toEqual([]);
    expect(all.tables[0]).toMatchObject({ titleKey: 'chat.figures.t.dnsClusters', rows: [['one', 9, 0.5, 'Route 53 Resolver'], ['quiet', 0, null, 'Route 53 Resolver']] });
  });

  it('dns: says whose response times they are, and that the figures are not complete', async () => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two');
    const both = [{ cluster: 'one', source: 'coredns' as const, count: 9, failRate: 0.5, p95: 2 }, { cluster: 'two', source: 'resolver' as const, count: 4, failRate: 0, p95: null }];
    vi.mocked(ddb.getDns).mockResolvedValue({ ...DNS, clusters: ['one', 'two'], byCluster: both, cut: true });
    expect((await shown('dns')).notes).toEqual([{ key: 'dns.timed', params: { names: 'one' } }, { key: 'dns.cut' }]);
    vi.mocked(ddb.getDns).mockResolvedValue({ ...DNS, clusters: ['one', 'two'], byCluster: [both[0], { ...both[1], source: 'coredns', p95: 1 }] });
    expect((await shown('dns')).notes).toEqual([]);
  });

  it('collection: a monitor that is asked for is listed, whatever cluster the page has chosen', async () => {
    const monitor = async (cluster: string) => shown('collection', '모니터', { focus: ['nfm-eks-two'], view: { cluster }, exact: true });
    expect(await monitor('one')).toMatchObject({ cluster: null, tables: [{ total: 2, rows: [['nfm-eks-two'], ['nfm-eks-one']].map((r) => expect.arrayContaining(r)) }] });
    expect(await monitor('two')).toMatchObject({ cluster: 'two', tables: [{ total: 1 }] });
  });

  it('collection: a monitor without metrics has no values, which is not the same as no traffic', async () => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two,nfm-eks-silent=silent');
    const figures = await shown('collection', '상태');
    expect(figures.tables[0].rows.find((r) => r[0] === 'nfm-eks-silent')).toEqual(['nfm-eks-silent', null, null, null, null]);
  });

  it('collection: the monitors of the cluster; the collection itself is one for all', async () => {
    const figures = await shown('collection', '상태', { view: { cluster: 'two' } });
    expect(figures).toMatchObject({ cluster: 'two', href: '/monitors?cluster=two' });
    expect(figures.tables[0].rows.map((r) => r[0])).toEqual(['nfm-eks-two']);
    expect(figures.notes).toContainEqual({ key: 'chat.figures.collectionAll' });
    expect((await shown('collection')).notes).toEqual([{ key: 'chat.figures.overlap' }]);
  });

  it('agents and contributors are not divided by cluster, so no cluster is named', async () => {
    vi.mocked(ddb.getCoverage).mockResolvedValue({ eksNodeCount: 7, standalone: [] });
    expect(await shown('agents', '에이전트', { view: { cluster: 'one' }, exact: true })).toMatchObject({ cluster: null, filters: { cluster: 'one' } });
  });

  it('clusters: the rows of the page, and no zero where nothing was checked', async () => {
    vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-eks-two=two,nfm-eks-three=three');
    const bucket = new Date(Math.floor(Date.now() / 300_000) * 300_000).toISOString();
    vi.mocked(ddb.getFlowsWindow).mockResolvedValue([...own, ...others].map((f) => ({ ...f, bucket })));
    vi.mocked(ddb.getFlowsWindowPair).mockResolvedValue({ current: hour([...own, ...others]), prior: hour([...own, ...others]) });
    vi.mocked(ddb.getCoverage).mockResolvedValue(null);
    const figures = await shown('clusters', '비교', { view: { range: '3h', cluster: 'one' }, exact: true });
    expect(figures).toMatchObject({ period: '3h', cluster: null, namespace: null, category: null, href: '/clusters?range=3h', sources: ['dynamodb', 'cloudwatch'] });
    expect([fact(figures, 'f.clusters'), fact(figures, 'f.clustersProblem'), fact(figures, 'f.clustersSilent')]).toEqual([3, 2, 1]);
    const rows = new Map(figures.tables[0].rows.map((r) => [r[0], r]));
    expect(rows.get('three')!.slice(1, 5)).toEqual(['empty', null, null, null]);
    expect(rows.get('two')!.slice(1, 3)).toEqual(['ok', 3]); // two targets and the monitor
    expect(figures.notes).toEqual([{ key: 'chat.figures.clustersHour' }]);
  });
});
