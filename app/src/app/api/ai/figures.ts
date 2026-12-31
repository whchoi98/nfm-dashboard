// The figures of an answer, made by the same handlers as the pages: same functions, same cache,
// same values. No model is involved.
import { buildAttentionView, type AlertsPayload, type AttentionItem } from '@/lib/analytics/attention';
import type { CostExplorerResult } from '@/lib/analytics/cost-explorer';
import type { HomePayload } from '@/lib/analytics/entity-ranking';
import { DEFAULT_FILTERS, lensQuery, type AnalyticsFilters, type TimeRange } from '@/lib/analytics/filters';
import type { LatencyLensResult } from '@/lib/analytics/latency';
import type { Mover, MoversResult } from '@/lib/analytics/movers';
import type { NetworkAnalyticsResult } from '@/lib/analytics/network-analytics';
import type { ReliabilityLensResult, ReliabilityRow } from '@/lib/analytics/reliability';
import { ratePerGb } from '@/lib/analytics/aggregate';
import { isStale, type StatusPayload } from '@/lib/collection-age';
import { getNfmMetrics } from '@/lib/cw-metrics';
import { mentionsCategories, mentionsNamespace, readScope, type Scope } from '@/lib/chat/scope';
import type {
  AnalysisKind, ChatView, FigureColumn, Figures, FiguresEvent, FigureTable, FigureUnit, FigureValue,
} from '@/lib/chat/types';
import { trafficSummary, type MonitorListItem } from '@/lib/monitors';
import type { MapCard, MapMetrics, TopologyMap } from '@/lib/topology-map/build';
import type { DnsAggregate, TopologySnapshot } from '@/lib/types';
import { findCard } from '@/app/topology/focus-param';
import { withQuery } from '@/app/home/links';
import { GET as alerts } from '../alerts/route';
import { GET as dns } from '../analytics/dns/route';
import { GET as latency } from '../analytics/latency/route';
import { GET as movers } from '../analytics/movers/route';
import { GET as reliability } from '../analytics/reliability/route';
import { GET as attention } from '../attention/route';
import { GET as costExplorer } from '../cost-explorer/route';
import { GET as home } from '../home/route';
import { GET as monitors } from '../monitors/route';
import { GET as network } from '../network/route';
import { GET as status } from '../status/route';
import { GET as topologyMap } from '../topology/map/route';
import { GET as topology } from '../topology/route';

/** Rows of a table: the answer stands below it. */
const ROWS = 5;
/** A cold window of 7 days takes longer; the answer then starts without figures. */
const TIMEOUT_MS = 10_000;

export interface FiguresRequest {
  kind: AnalysisKind;
  question: string;
  view: ChatView;
  /** Targets that a button names; without them the names in the question count. */
  focus: string[];
  deep: boolean;
}
interface Context extends FiguresRequest { scope: Scope; filters: AnalyticsFilters }
type Part = Pick<Figures, 'tables' | 'href'> & Partial<Pick<Figures, 'period' | 'namespace' | 'category' | 'facts' | 'notes' | 'sources'>>;

type Handler = (req: Request) => Promise<Response>;
async function read<T>(handler: Handler, query = ''): Promise<T> {
  // Only the query counts for the handlers and for the key of their cache.
  const res = await handler(new Request(`http://internal/${query}`));
  if (!res.ok) throw new Error(`a handler answered ${res.status}`);
  return res.json() as Promise<T>;
}

const column = (labelKey: string, unit: FigureUnit): FigureColumn => ({ labelKey, unit });
const TARGET = column('insights.reliability.colEntity', 'label');
const BYTES = column('insights.reliability.colBytes', 'bytes');
const RETRANS = column('metric.RETRANSMISSIONS', 'count');
const TIMEOUTS = column('metric.TIMEOUTS', 'count');
const CATEGORY = column('filter.category', 'category');
const NAMESPACE = column('filter.namespace', 'label');
const COST = column('chat.figures.c.usd', 'usd');

/** `cut`: the handler answers only the first rows, so how many more there are is not known. */
function table<R>(titleKey: string, rows: R[], columns: [FigureColumn, (row: R) => FigureValue][], cut = false): FigureTable {
  return {
    titleKey: `chat.figures.t.${titleKey}`, columns: columns.map(([c]) => c),
    total: cut && rows.length > ROWS ? null : rows.length,
    rows: rows.slice(0, ROWS).map((row) => columns.map(([, value]) => value(row))),
  };
}

const active = (value: string) => (value === 'all' ? null : value);
/** The page with the range and the filters of the figures. */
const page = (path: string, { filters }: Context, params: Record<string, string> = {}) => withQuery(path, {
  ...params, range: filters.range,
  namespace: active(filters.namespace) ?? undefined, category: active(filters.category) ?? undefined,
});
const byNumber = <R>(...values: ((row: R) => number)[]) => (x: R, y: R) => {
  for (const value of values) if (value(x) !== value(y)) return value(y) - value(x);
  return 0;
};

async function attentionFigures({ view, scope }: Context): Promise<Part | null> {
  const [flow, alertsNow, statusNow] = await Promise.all([
    read<{ items: AttentionItem[]; observed: boolean; compared: boolean }>(
      attention, `?retrans=${view.retrans}&timeout=${view.timeout}&sigma=${view.sigma}`),
    read<AlertsPayload>(alerts).catch(() => null),
    read<StatusPayload>(status),
  ]);
  const { items, notice, hidden, notCompared, alertsFailed, failedQueries } = buildAttentionView({
    flow: { state: 'ok', ...flow },
    alerts: { state: alertsNow ? 'ok' : 'failed', data: alertsNow },
    status: { state: 'ok', stale: isStale(statusNow), stats: statusNow.stats },
    namespace: scope.namespace,
  });
  if (notice && notice !== 'empty') return null;
  return {
    period: 'hourPair', category: null, sources: ['dynamodb', 'cloudwatch'],
    facts: [{ labelKey: 'chat.figures.f.items', unit: 'count', value: items.length }],
    tables: [table('attention', items, [
      [column('chat.figures.c.severity', 'severity'), (i) => i.severity], [TARGET, (i) => i.name],
      [column('chat.figures.c.signals', 'signals'), (i) => i.signals],
    ])],
    notes: [
      ...(failedQueries ? [{ key: 'home.attention.partial', params: failedQueries }] : []),
      ...(notCompared ? [{ key: 'home.attention.notCompared' }] : []),
      ...(alertsFailed ? [{ key: 'home.attention.alertsFailed' }] : []),
      ...(hidden ? [{ key: 'home.attention.hidden', params: { n: hidden } }] : []),
    ],
    href: withQuery('/', { namespace: active(scope.namespace) ?? undefined }),
  };
}

const readNetwork = ({ filters }: Context) =>
  read<NetworkAnalyticsResult>(network, `${lensQuery(filters)}&src=service&dst=service&metric=volume`);

async function reliabilityFigures(ctx: Context): Promise<Part | null> {
  const [lens, all] = await Promise.all([
    read<ReliabilityLensResult>(reliability, lensQuery(ctx.filters)), readNetwork(ctx),
  ]);
  if (lens.hotspots.length === 0) return null;
  // By number: a rate per GB of a few KB is high after one event.
  const most = (count: 'retransmissions' | 'timeouts', rate: 'retransRate' | 'timeoutRate') =>
    lens.hotspots.filter((r) => r[count] > 0).sort(byNumber<ReliabilityRow>((r) => r[count], (r) => r[rate]));
  return {
    facts: [
      { labelKey: 'chat.figures.f.retransRate', unit: 'rate', value: all.retransRateOverall },
      { labelKey: 'chat.figures.f.breaches', unit: 'count', value: lens.breaches.length },
    ],
    tables: [
      table('retrans', most('retransmissions', 'retransRate'), [
        [TARGET, (r) => r.label], [RETRANS, (r) => r.retransmissions],
        [column('insights.reliability.colRetransRate', 'perGb'), (r) => r.retransRate], [BYTES, (r) => r.bytes]]),
      table('timeouts', most('timeouts', 'timeoutRate'), [
        [TARGET, (r) => r.label], [TIMEOUTS, (r) => r.timeouts],
        [column('insights.reliability.colTimeoutRate', 'perGb'), (r) => r.timeoutRate], [BYTES, (r) => r.bytes]]),
    ],
    href: page('/insights', ctx, { tab: 'reliability' }),
  };
}

async function latencyFigures(ctx: Context): Promise<Part | null> {
  const { overall, slowest } = await read<LatencyLensResult>(latency, lensQuery(ctx.filters));
  if (overall.count > 0) {
    return {
      facts: [{ labelKey: 'chat.figures.f.rttP50', unit: 'micros', value: overall.p50 },
        { labelKey: 'chat.figures.f.rttP95', unit: 'micros', value: overall.p95 }],
      tables: [table('slowest', slowest, [
        [column('chat.figures.c.path', 'label'), (r) => r.label], [column('metric.ROUND_TRIP_TIME', 'micros'), (r) => r.rtt]], true)],
      href: page('/insights', ctx, { tab: 'latency' }),
    };
  }
  // The metrics of the monitors are those of the last hour.
  if (ctx.scope.rangeNamed && ctx.filters.range !== '1h') return null;
  const [{ monitors: names }, metrics] = await Promise.all([
    read<{ monitors: MonitorListItem[] }>(monitors), getNfmMetrics(),
  ]);
  const rows = names.map(({ name }) => ({ name, ...trafficSummary(metrics, name) })).filter((r) => r.rttMin !== null);
  if (rows.length === 0) return null;
  return {
    period: '1h', namespace: null, category: null, sources: ['cloudwatch'], notes: [{ key: 'chat.figures.noPathRtt' }],
    tables: [table('rttMonitors', rows, [
      [column('chat.figures.c.monitor', 'text'), (r) => r.name],
      [column('chat.figures.c.rttMin', 'micros'), (r) => r.rttMin],
      [column('chat.figures.c.p50', 'micros'), (r) => r.rttP50], [column('chat.figures.c.p95', 'micros'), (r) => r.rttP95]])],
    href: '/monitors',
  };
}

async function costFigures(ctx: Context): Promise<Part | null> {
  const lens = await read<CostExplorerResult>(costExplorer, lensQuery(ctx.filters));
  if (lens.byNamespace.length === 0) return null; // no transfer at all
  const categories = Object.entries(lens.byCategory).filter(([, c]) => c.bytes > 0)
    .sort(byNumber<[string, { bytes: number; usd: number }]>(([, c]) => c.usd, ([, c]) => c.bytes));
  return {
    facts: [{ labelKey: 'cost.windowTotal', unit: 'usd', value: lens.totalUsd },
      { labelKey: 'cost.monthly', unit: 'usd', value: lens.monthlyRunRate }],
    tables: [
      mentionsNamespace(ctx.question)
        ? table('costNamespaces', lens.byNamespace, [[NAMESPACE, (r) => r.label], [BYTES, (r) => r.bytes], [COST, (r) => r.usd]])
        : table('costPaths', lens.savings, [[column('chat.figures.c.path', 'label'), (r) => r.label], [COST, (r) => r.usd]], true),
      table('costCategories', categories, [[CATEGORY, ([name]) => name], [BYTES, ([, c]) => c.bytes], [COST, ([, c]) => c.usd]]),
    ],
    notes: [{ key: 'cost.estimateNote' }],
    href: page('/cost', ctx),
  };
}

async function changeFigures(ctx: Context): Promise<Part | null> {
  const lens = await read<MoversResult>(movers, lensQuery(ctx.filters));
  if (lens.insufficientPrior || lens.dataTransferred.length === 0) return null;
  const changes = (title: string, rows: Mover[], unit: FigureUnit) => table(title, rows, [
    [TARGET, (m) => m.label], [column('chat.figures.c.now', unit), (m) => m.current],
    [column('chat.figures.c.before', unit), (m) => m.prior], [column('chat.figures.c.change', 'change'), (m) => m.deltaPct]], true);
  return {
    tables: [changes('changedTraffic', lens.dataTransferred, 'bytes'), changes('changedRetrans', lens.retransmissions, 'count')],
    href: page('/insights', ctx, { tab: 'movers' }),
  };
}

async function trafficFigures(ctx: Context): Promise<Part | null> {
  const lens = await readNetwork(ctx);
  if (lens.totalBytes === 0) return null;
  const ranking = async (view: 'network' | 'kubernetes') =>
    read<HomePayload>(home, `${lensQuery(ctx.filters)}&view=${view}`);
  const second = async (): Promise<FigureTable> => {
    if (mentionsNamespace(ctx.question)) {
      const answer = await ranking('kubernetes');
      return table('namespaces', answer.view === 'kubernetes' ? answer.namespaces.rows : [],
        [[NAMESPACE, (r) => r.name], [BYTES, (r) => r.total]], true);
    }
    if (mentionsCategories(ctx.question)) {
      const answer = await ranking('network');
      return table('categories', answer.view === 'network' ? answer.categories.rows : [],
        [[CATEGORY, (r) => r.name], [BYTES, (r) => r.total]], true);
    }
    const { hotspots } = await read<ReliabilityLensResult>(reliability, lensQuery(ctx.filters));
    return table('services', hotspots.sort(byNumber<ReliabilityRow>((r) => r.bytes)), [[TARGET, (r) => r.label], [BYTES, (r) => r.bytes]]);
  };
  return {
    facts: [{ labelKey: 'chat.figures.f.total', unit: 'bytes', value: lens.totalBytes }],
    tables: [
      table('pairs', lens.pairs, [[column('network.col.source', 'label'), (p) => p.source],
        [column('network.col.dest', 'label'), (p) => p.dest], [BYTES, (p) => p.bytes]], true),
      await second(),
    ],
    href: page('/network', ctx),
  };
}

/** The cards that the button or the question names: a namespace and name, a pod, an address or an ID. */
function namedCards(map: TopologyMap, { question, focus, scope }: Context): { card: MapCard; name: string }[] {
  const names = focus.length ? focus : (question.match(/[a-z0-9][a-z0-9./:-]*[a-z0-9]/gi) ?? []);
  const found = new Map<string, { card: MapCard; name: string }>();
  for (const name of names) {
    // A name alone means the one in the selected namespace, if there is one.
    const inNamespace = scope.namespace !== 'all' && !name.includes('/') ? findCard(map, `${scope.namespace}/${name}`) : null;
    const card = map.cards.find((c) => c.id === name) ?? inNamespace ?? findCard(map, name);
    if (card && !found.has(card.id)) found.set(card.id, { card, name });
  }
  return [...found.values()];
}

async function workloadFigures(ctx: Context): Promise<Part | null> {
  const { range } = ctx.filters;
  const map = await read<TopologyMap>(topologyMap, lensQuery({ ...DEFAULT_FILTERS, range }));
  const named = namedCards(map, ctx);
  if (named.length === 0 || named.length > 2) return null;
  const [{ card, name }, other] = named;
  const cards = new Map(map.cards.map((c) => [c.id, c]));
  const peers = map.links.flatMap((link) => {
    const peer = cards.get(link.a === card.id ? link.b : link.b === card.id ? link.a : '');
    return peer && (!other || peer.id === other.card.id) ? [{ peer, ...link.metrics }] : [];
  });
  type Peer = (typeof peers)[number];
  const errors = (p: Peer) => p.retransmissions + p.timeouts;
  const volume = (p: Peer) => p.bytes;
  const failing = peers.filter((p) => errors(p) > 0);
  const problems = ctx.deep && !other && failing.length > 0;
  const target = (c: MapCard): FigureValue => ({ id: c.id, box: c.box, name: c.name });
  const peerTable = (title: string, rows: Peer[]) => table(title, rows, [
    [column('chat.figures.c.peer', 'card'), (p) => target(p.peer)],
    [BYTES, volume], [RETRANS, (p) => p.retransmissions], [TIMEOUTS, (p) => p.timeouts]]);
  // One pod, address or instance of a larger card: its own figures come first, since the sum of
  // the card can say something else. Links exist between cards only, so the peers are those of the card.
  const asked = name.slice(name.indexOf('/') + 1).toLowerCase();
  const member = !other && card.memberCount > 1 && card.name.toLowerCase() !== asked
    ? card.members.find((m) => m.name.toLowerCase() === asked) : undefined;
  const own = (member ?? card).metrics;
  const rate = (m: MapMetrics) => (m.bytes ? ratePerGb(m.retransmissions, m.bytes) : null);
  return {
    namespace: null, category: null,
    notes: member ? [{ key: 'chat.figures.groupPeers' }] : [],
    facts: [
      member ? { labelKey: 'chat.figures.f.workload', unit: 'text', value: member.name }
        : { labelKey: 'chat.figures.f.workload', unit: 'card', value: target(card) },
      { labelKey: 'insights.reliability.colBytes', unit: 'bytes', value: own.bytes },
      { labelKey: 'metric.RETRANSMISSIONS', unit: 'count', value: own.retransmissions },
      { labelKey: 'chat.figures.f.rate', unit: 'rate', value: rate(own) },
      { labelKey: 'metric.TIMEOUTS', unit: 'count', value: own.timeouts },
      ...(member ? [
        { labelKey: 'chat.figures.f.group', unit: 'card' as const, value: target(card) },
        { labelKey: 'chat.figures.f.members', unit: 'count' as const, value: card.memberCount },
        { labelKey: 'chat.figures.f.groupBytes', unit: 'bytes' as const, value: card.metrics.bytes },
        { labelKey: 'chat.figures.f.groupRate', unit: 'rate' as const, value: rate(card.metrics) },
      ] : [{ labelKey: 'chat.figures.f.inside', unit: 'bytes' as const, value: card.inside.bytes }]),
    ],
    // Behind a problem are the peers with errors, which are not always those with the most traffic.
    tables: [
      ...(problems ? [peerTable('peersErrors', failing.sort(byNumber(errors, volume)))] : []),
      ...(problems && peers.length === 1 ? [] : [peerTable('peers', peers.sort(byNumber(volume)))]),
    ],
    // The page looks for names, not for IDs of cards.
    href: withQuery('/topology', {
      range, focus: name !== card.id ? name : card.box.name ? `${card.box.name}/${card.name}` : card.name,
    }),
  };
}

async function dnsFigures(): Promise<Part | null> {
  const { enabled, failures, topDomains, latency: ms, bySource, cycleTs } = await read<DnsAggregate>(dns);
  if (!enabled || (failures.length === 0 && topDomains.length === 0)) return null;
  const failed = (f: DnsAggregate['failures'][number]) => f.nxdomain + f.servfail;
  return {
    period: 'latest', namespace: null, category: null,
    facts: [
      { labelKey: 'chat.figures.f.collected', unit: 'time', value: cycleTs ?? null },
      ...(ms.count ? [{ labelKey: 'chat.figures.f.dnsP50', unit: 'millis' as const, value: ms.p50 },
        { labelKey: 'chat.figures.f.dnsP95', unit: 'millis' as const, value: ms.p95 }] : []),
      ...(bySource ? [{ labelKey: 'chat.figures.f.coreDnsFailRate', unit: 'share' as const, value: bySource.coredns.failRate },
        { labelKey: 'chat.figures.f.resolverFailRate', unit: 'share' as const, value: bySource.resolver.failRate }] : []),
    ],
    tables: [
      table('dnsFailures', [...failures].sort(byNumber(failed, (f) => f.failRate)), [
        [column('chat.figures.c.source', 'label'), (f) => f.label], [column('chat.figures.c.failures', 'count'), failed],
        [column('chat.figures.c.queries', 'count'), (f) => f.total], [column('insights.dns.failRate', 'share'), (f) => f.failRate]]),
      table('dnsDomains', [...topDomains].sort(byNumber((d) => d.count)), [
        [column('chat.figures.c.domain', 'text'), (d) => d.name], [column('chat.figures.c.queries', 'count'), (d) => d.count]], true),
    ],
    href: '/insights?tab=dns',
  };
}

async function collectionFigures(): Promise<Part | null> {
  const [{ cycleTs, ageSeconds, stats }, list] = await Promise.all([
    read<StatusPayload>(status), read<{ monitors: MonitorListItem[] }>(monitors),
  ]);
  if (!cycleTs) return null;
  return {
    period: 'latest', namespace: null, category: null, sources: ['dynamodb', 'cloudwatch'],
    facts: [
      { labelKey: 'chat.figures.f.collected', unit: 'time', value: cycleTs },
      { labelKey: 'chat.figures.f.age', unit: 'age', value: ageSeconds },
      { labelKey: 'chat.figures.f.queries', unit: 'text', value: stats ? `${stats.succeeded}/${stats.started}` : null },
    ],
    tables: [table('monitors', list.monitors, [
      [column('chat.figures.c.monitor', 'text'), (m) => m.name], [column('chat.figures.c.health', 'health'), (m) => m.nhi],
      [BYTES, (m) => m.dataTransferred], [RETRANS, (m) => m.retransmissions], [TIMEOUTS, (m) => m.timeouts]])],
    notes: [{ key: 'chat.figures.overlap' }],
    href: '/monitors',
  };
}

/** Kinds that show one period only, and the range of a question that means it. */
const FIXED: Partial<Record<AnalysisKind, TimeRange | null>> = { attention: '1h', collection: '1h', dns: null };

const READERS: Record<Exclude<AnalysisKind, 'none'>, (ctx: Context) => Promise<Part | null>> = {
  attention: attentionFigures, reliability: reliabilityFigures, latency: latencyFigures, cost: costFigures,
  changes: changeFigures, traffic: trafficFigures, workload: workloadFigures, dns: dnsFigures, collection: collectionFigures,
};

async function build(request: FiguresRequest): Promise<Figures | null> {
  const { kind, question, view } = request;
  if (kind === 'none') return null;
  const { nodes } = await read<TopologySnapshot>(topology);
  const names = [...new Set(nodes.map((n) => n.namespace).filter((ns) => ns !== undefined))];
  // The two ends of a connection may stand in two namespaces, which no filter of a page can serve.
  const scope = readScope(question, view, names) ?? (kind === 'workload' ? readScope(question, view, []) : null);
  if (!scope || (kind in FIXED && scope.rangeNamed && scope.range !== FIXED[kind])) return null;
  const { range, namespace, category } = scope;
  const part = await READERS[kind]({ ...request, scope, filters: { ...DEFAULT_FILTERS, range, namespace, category } });
  return part && {
    kind, period: range, namespace: active(namespace), category: active(category),
    facts: [], notes: [], sources: ['dynamodb'], ...part,
  };
}

/** Never throws: without figures the question is answered as it was before there were any. */
export async function readFigures(request: FiguresRequest): Promise<FiguresEvent> {
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    build(request).then(
      (figures) => ({ state: figures ? 'shown' as const : 'none' as const, figures }),
      (e) => {
        console.error(`[api/ai] figures (${request.kind}) failed:`, e);
        return { state: 'error' as const, figures: null };
      },
    ),
    new Promise<{ state: 'timeout'; figures: null }>((resolve) => {
      timer = setTimeout(() => resolve({ state: 'timeout', figures: null }), TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  return { ...result, ms: Date.now() - start };
}
