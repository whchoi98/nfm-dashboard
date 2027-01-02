// The figures of an answer, made by the same handlers as the pages: same functions, same cache,
// same values. No model is involved.
import { buildAttentionView, type AlertsPayload, type AttentionItem } from '@/lib/analytics/attention';
import type { CostExplorerResult } from '@/lib/analytics/cost-explorer';
import type { HomePayload } from '@/lib/analytics/entity-ranking';
import { DEFAULT_FILTERS, lensQuery, type TimeRange } from '@/lib/analytics/filters';
import type { LatencyLensResult } from '@/lib/analytics/latency';
import type { Mover, MoversResult } from '@/lib/analytics/movers';
import type { NetworkAnalyticsResult } from '@/lib/analytics/network-analytics';
import type { ReliabilityLensResult, ReliabilityRow } from '@/lib/analytics/reliability';
import { ratePerGb } from '@/lib/analytics/aggregate';
import { isStale, type StatusPayload } from '@/lib/collection-age';
import {
  MAX_QUESTION, mentionsCategories, mentionsNamespace, namesUnknownCluster, namesUnknownNamespace, readScope, type Scope,
} from '@/lib/chat/scope';
import type { ChatView, FigureKind, Figures, FiguresEvent, FigureTable, FigureUnit } from '@/lib/chat/types';
import { splitCluster } from '@/lib/cluster-name';
import { clusterNames, parseMonitorConfig, type MonitorListItem, type MonitorRttPayload } from '@/lib/monitors';
import { dnsFromResolver, dnsState, dnsTimedIn } from '@/lib/overview-metrics';
import type { MapCard, MapMember, MapMetrics, TopologyMap } from '@/lib/topology-map/build';
import { isOtherVpc } from '@/lib/topology-map/card-text';
import { workloadName } from '@/lib/topology-map/names';
import { addMetrics, cardStatus, cardTotal, DEFAULT_RATES, judge, judged, minBytesFor, worse, type MapStatus } from '@/lib/topology-map/view';
import type { DnsAggregate, TopologySnapshot } from '@/lib/types';
import { findCards, isMember, withoutCluster } from '@/app/topology/focus-param';
import { withQuery } from '@/app/home/links';
import type { AttentionPayload } from '@/lib/attention-now';
import { GET as alerts } from '../alerts/route';
import { GET as dns } from '../analytics/dns/route';
import { GET as latency } from '../analytics/latency/route';
import { GET as latencyMonitors } from '../analytics/latency/monitors/route';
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
import {
  active, byNumber, BYTES, cardNames, CATEGORY, clusterParam, column, NAMESPACE, page, RETRANS, STATUS, table, TARGET, TIMEOUTS,
  type Context, type FiguresRequest, type Handler, type Part, type Read,
} from './figure-parts';
import { PAGE_READERS } from './page-figures';

/** A cold window of 7 days takes longer; the answer then starts without figures. */
const TIMEOUT_MS = 10_000;
/** Athena adds up a report in up to about 20 s, and without it the button of its page has nothing to explain. */
const REPORT_TIMEOUT_MS = 35_000;

/** After the end nobody waits for the figures, so no further read of the tables starts. */
const reader = (over: AbortSignal): Read => async <T>(handler: Handler, query = '') => {
  over.throwIfAborted();
  // Only the query counts for the handlers and for the key of their cache.
  const res = await handler(new Request(`http://internal/${query}`));
  if (!res.ok) throw new Error(`a handler answered ${res.status}`);
  return res.json() as Promise<T>;
};

async function attentionFigures(ctx: Context): Promise<Part | null> {
  const { view, filters: { namespace, cluster }, read } = ctx;
  const [flow, alertsNow, statusNow] = await Promise.all([
    read<AttentionPayload>(attention, `?retrans=${view.retrans}&timeout=${view.timeout}&sigma=${view.sigma}`),
    read<AlertsPayload>(alerts).catch(() => null),
    read<StatusPayload>(status),
  ]);
  const { items, notice, hidden, notCompared, lacking, silent, alertsFailed, failedQueries } = buildAttentionView({
    flow: { state: 'ok', ...flow },
    alerts: { state: alertsNow ? 'ok' : 'failed', data: alertsNow },
    status: { state: 'ok', stale: isStale(statusNow), stats: statusNow.stats },
    namespace, cluster, clusters: clusterNames(process.env.MONITORS),
  });
  if (notice && notice !== 'empty' && notice !== 'silent') return null;
  // Nobody looked at a cluster without data, so its empty list is no result.
  const unchecked = notice === 'silent' && items.length === 0;
  return {
    period: 'hourPair', category: null, sources: ['dynamodb', 'cloudwatch'],
    facts: unchecked ? [] : [{ labelKey: 'chat.figures.f.items', unit: 'count', value: items.length }],
    tables: unchecked ? [] : [table('attention', items, [
      [column('chat.figures.c.severity', 'severity'), (i) => i.severity], [TARGET, (i) => i.name],
      [column('chat.figures.c.signals', 'signals'), (i) => i.signals],
    ])],
    notes: [
      ...(notice === 'silent' ? [{ key: 'home.attention.silent' }]
        : silent.length ? [{ key: 'home.attention.silentIn', params: { names: silent.join(', ') } }] : []),
      ...(failedQueries ? [{ key: 'home.attention.partial', params: failedQueries }] : []),
      ...(notCompared ? [{ key: 'home.attention.notCompared' }] : []),
      ...(lacking.length ? [{ key: 'home.attention.lacking', params: { names: lacking.join(', ') } }] : []),
      ...(alertsFailed ? [{ key: 'home.attention.alertsFailed' }] : []),
      ...(hidden ? [{ key: 'home.attention.hidden', params: { n: hidden } }] : []),
    ],
    href: withQuery('/', { namespace: active(namespace) ?? undefined, cluster: clusterParam(ctx) }),
  };
}

const readNetwork = ({ filters, read }: Context) =>
  read<NetworkAnalyticsResult>(network, `${lensQuery(filters)}&src=service&dst=service&metric=volume`);

async function reliabilityFigures(ctx: Context): Promise<Part | null> {
  const [lens, all] = await Promise.all([
    ctx.read<ReliabilityLensResult>(reliability, lensQuery(ctx.filters)), readNetwork(ctx),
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
  const { overall, slowest } = await ctx.read<LatencyLensResult>(latency, lensQuery(ctx.filters));
  if (overall.count > 0) {
    return {
      facts: [{ labelKey: 'chat.figures.f.rttP50', unit: 'micros', value: overall.p50 },
        { labelKey: 'chat.figures.f.rttP95', unit: 'micros', value: overall.p95 }],
      tables: [table('slowest', slowest, [
        [column('chat.figures.c.path', 'label'), (r) => r.label], [column('metric.ROUND_TRIP_TIME', 'micros'), (r) => r.rtt]], true)],
      href: page('/insights', ctx, { tab: 'latency' }),
    };
  }
  if (ctx.scope.namespaceNamed) return null; // no monitor is one namespace
  const everything = { ...ctx.filters, namespace: 'all', category: 'all' };
  const { monitors: rows } = await ctx.read<MonitorRttPayload>(latencyMonitors, lensQuery(everything));
  if (rows.length === 0) return null;
  return {
    namespace: null, category: null, sources: ['cloudwatch'], notes: [{ key: 'chat.figures.noPathRtt' }],
    tables: [table('rttMonitors', rows, [
      [column('chat.figures.c.monitor', 'text'), (r) => r.name],
      [column('chat.figures.c.rttMin', 'micros'), (r) => r.min],
      [column('chat.figures.c.p50', 'micros'), (r) => r.p50], [column('chat.figures.c.p95', 'micros'), (r) => r.p95]])],
    href: page('/insights', { ...ctx, filters: everything }, { tab: 'latency' }),
  };
}

async function costFigures(ctx: Context): Promise<Part | null> {
  const lens = await ctx.read<CostExplorerResult>(costExplorer, lensQuery(ctx.filters));
  if (lens.byNamespace.length === 0) return null; // no transfer at all
  // For a month, as on the page.
  const month = (r: { usd: number }) => r.usd * lens.monthFactor;
  const MONTHLY_COST = column('chat.figures.c.usdMonth', 'usd');
  const categories = Object.entries(lens.byCategory).filter(([, c]) => c.bytes > 0)
    .sort(byNumber<[string, { bytes: number; usd: number }]>(([, c]) => c.usd, ([, c]) => c.bytes));
  return {
    facts: [{ labelKey: 'cost.windowTotal', unit: 'usd', value: lens.totalUsd },
      { labelKey: 'cost.monthly', unit: 'usd', value: lens.monthlyRunRate }],
    tables: [
      mentionsNamespace(ctx.question)
        ? table('costNamespaces', lens.byNamespace, [[NAMESPACE, (r) => r.label], [BYTES, (r) => r.bytes], [MONTHLY_COST, month]])
        : table('costPaths', lens.savings, [[column('chat.figures.c.path', 'label'), (r) => r.label], [MONTHLY_COST, month]], true),
      table('costCategories', categories, [[CATEGORY, ([name]) => name], [BYTES, ([, c]) => c.bytes], [MONTHLY_COST, ([, c]) => month(c)]]),
    ],
    notes: [{ key: 'cost.estimateNote' }],
    href: page('/cost', ctx),
  };
}

async function changeFigures(ctx: Context): Promise<Part | null> {
  const lens = await ctx.read<MoversResult>(movers, lensQuery(ctx.filters));
  if (lens.insufficientPrior || lens.dataTransferred.length === 0) return null;
  const changes = (title: string, rows: Mover[], unit: FigureUnit) => table(title, rows, [
    [TARGET, (m) => m.label], [column('chat.figures.c.now', unit), (m) => m.current],
    [column('chat.figures.c.before', unit), (m) => m.prior], [column('chat.figures.c.change', 'change'), (m) => m.deltaPct]], true);
  return {
    tables: [changes('changedTraffic', lens.dataTransferred, 'bytes'), changes('changedRetrans', lens.retransmissions, 'count'),
      ...(lens.timeouts.length ? [changes('changedTimeouts', lens.timeouts, 'count')] : [])],
    href: page('/insights', ctx, { tab: 'movers' }),
  };
}

async function trafficFigures(ctx: Context): Promise<Part | null> {
  const lens = await readNetwork(ctx);
  if (lens.totalBytes === 0) return null;
  const ranking = async (view: 'network' | 'kubernetes') =>
    ctx.read<HomePayload>(home, `${lensQuery(ctx.filters)}&view=${view}`);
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
    const { hotspots } = await ctx.read<ReliabilityLensResult>(reliability, lensQuery(ctx.filters));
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

interface Target {
  /** Several when clusters have the same name: the home page adds them up, and so do the figures. */
  cards: MapCard[];
  /** What was asked for inside the cards: a pod, an address or an instance. null: the cards themselves. */
  member: string | null;
}

const lower = (text: string) => text.toLowerCase();
/** How the pages name a server with one address and no Kubernetes name (`entitiesOf`, `instanceNames`). */
const SERVER = /^(i-[0-9a-f]+) \((.+)\)$/;
const afterSlash = (name: string) => name.slice(name.indexOf('/') + 1);

/** The targets that the button or the question names; null when a name can mean different things. */
function namedTargets(map: TopologyMap, { question, focus, scope }: Context): Target[] | null {
  // A fixed card such as "ip" has a code for a name, which is also a word of a question.
  const known = new Set(map.cards.flatMap((c) => [
    ...(c.box.kind === 'outside' && !isOtherVpc(c) ? [] : [c.name]), ...c.members.map((m) => m.name)]).map(lower));
  const ownName = (shown: string) => lower(afterSlash(splitCluster(shown).name));
  const isKnown = (word: string) => known.has(ownName(word)) || known.has(workloadName(ownName(word)));
  const names = focus.length ? focus
    : [...new Set(question.match(/[a-z0-9][a-z0-9./:-]*[a-z0-9](?:@[a-z0-9_-]+)?/gi) ?? [])].filter(isKnown);
  const found = new Map<string, Target>();
  for (const shown of names) {
    const [, id, address] = shown.match(SERVER) ?? [];
    const name = id && !findCards(map, id).length ? address : id ?? shown;
    // A name alone means the one in the selected namespace, if there is one.
    const inNamespace = scope.namespace !== 'all' && !name.includes('/') ? findCards(map, `${scope.namespace}/${name}`) : [];
    // "cart" of a namespace that the question names and that has none is not the one of another namespace.
    const cards = inNamespace.length || (scope.namespaceNamed && !name.includes('/')) ? inNamespace : findCards(map, name);
    if (!cards.length) continue;
    if (new Set(cards.map((c) => c.box.name)).size > 1) return null;
    const asked = ownName(withoutCluster(name));
    const member = cards.some((c) => c.id === name || lower(c.name) === asked) ? null : asked;
    const key = cards.map((c) => c.id).join();
    const same = found.get(key);
    // The map has no values between two pods of one card.
    if (same?.member && member && same.member !== member) return null;
    if (!same?.member) found.set(key, { cards, member });
  }
  // "cart" with one of its pods: the pod is meant, which only one of the clusters may have.
  const targets = [...found.values()];
  const isInside = (a: Target, b: Target) => a.cards.length < b.cards.length && a.cards.every((c) => b.cards.includes(c));
  return targets.filter((t) => !targets.some((other) => isInside(other, t)));
}

const retransRate = (m: MapMetrics) => (m.bytes ? ratePerGb(m.retransmissions, m.bytes) : null);
const timeoutRate = (m: MapMetrics) => (m.bytes ? ratePerGb(m.timeouts, m.bytes) : null);

async function workloadFigures(ctx: Context): Promise<Part | null> {
  const { range, category, cluster } = ctx.filters;
  const map = await ctx.read<TopologyMap>(topologyMap, lensQuery({ ...DEFAULT_FILTERS, range, category, cluster }));
  const named = namedTargets(map, ctx);
  if (!named || named.length === 0 || named.length > 2) return null;
  const [target, other] = named;
  const thresholds = { ...DEFAULT_RATES, minBytes: minBytesFor(map.windowSeconds) };
  const links = judged(map, thresholds);
  const cardOf = new Map(map.cards.map((c) => [c.id, c]));
  const isOf = ({ cards }: Target, id: string) => cards.some((c) => c.id === id);

  const { homonyms, label } = cardNames(map);

  interface Row { card: MapCard; metrics: MapMetrics; status: MapStatus }
  const errors = ({ metrics }: Row) => metrics.retransmissions + metrics.timeouts;
  const volume = ({ metrics }: Row) => metrics.bytes;
  const cardTable = (title: string, first: string, rows: Row[]) => table(title, rows, [
    [column(first, 'card'), (r) => label(r.card)], [STATUS, (r) => r.status], [BYTES, volume],
    [RETRANS, (r) => r.metrics.retransmissions], [TIMEOUTS, (r) => r.metrics.timeouts]]);

  const byPeer = new Map<string, Row>();
  for (const link of links) {
    for (const [mine, id] of [[link.a, link.b], [link.b, link.a]]) {
      const card = cardOf.get(id);
      if (!card || !isOf(target, mine) || isOf(target, id) || (other && !isOf(other, id))) continue;
      const sum = byPeer.get(id);
      byPeer.set(id, sum ? { card, metrics: addMetrics(sum.metrics, link.metrics), status: worse(sum.status, link.status) }
        : { card, metrics: link.metrics, status: link.status });
    }
  }
  const peers = [...byPeer.values()];
  const failing = peers.filter((p) => errors(p) > 0);
  const problems = ctx.deep && !other && failing.length > 0;

  // One pod, address or instance of a larger card: its own figures come first, since the sum of
  // the card can say something else. Links exist between cards only, so the peers are those of the card.
  // An instance can have several addresses in it, which are one target.
  const memberOf = ({ members }: MapCard): MapMember | null => {
    const own = members.filter((m) => target.member !== null && isMember(m, target.member));
    return own.length > 1 ? { name: own[0].instance ?? own[0].name, metrics: addMetrics(...own.map((m) => m.metrics)) } : own[0] ?? null;
  };
  const members = target.cards.flatMap((card) => memberOf(card) ?? []);
  const isGroup = target.cards.some((c) => c.memberCount > 1);
  const member = isGroup && !other && members.length === target.cards.length ? members[0] : undefined;
  const places: Row[] = target.cards.map((card, i) => (member
    ? { card, metrics: members[i].metrics, status: judge(members[i].metrics, thresholds).status }
    : { card, metrics: cardTotal(card), status: cardStatus(card, links, thresholds) }))
    .sort(byNumber(errors, volume));
  // A link between two cards of the target is in the total of both.
  const within = member ? [] : links.filter((l) => isOf(target, l.a) && isOf(target, l.b)).map((l) => l.metrics);
  const twice = addMetrics(...within);
  const sum = addMetrics(...places.map((p) => p.metrics));
  const own: MapMetrics = { bytes: sum.bytes - twice.bytes, retransmissions: sum.retransmissions - twice.retransmissions,
    timeouts: sum.timeouts - twice.timeouts };
  const inside = addMetrics(...target.cards.map((c) => c.inside), ...within);
  const [{ card }] = places;
  const several = places.length > 1;
  const group = cardTotal(card);
  /** A pod was asked for, but the values are those of the card it belongs to. */
  const onlyGroup = named.some((t) => t.member && !(t === target && member)
    && t.cards.some((c) => c.memberCount > 1 || !(c.members[0] && isMember(c.members[0], t.member!))));

  return {
    namespace: null,
    notes: [
      ...(several ? [{ key: 'chat.figures.severalPlaces' }] : []),
      ...(member ? [{ key: 'chat.figures.groupPeers' }] : []),
      ...(onlyGroup ? [{ key: 'chat.figures.groupOnly' }] : []),
    ],
    facts: [
      member ? { labelKey: 'chat.figures.f.workload', unit: 'text', value: member.name }
        : { labelKey: 'chat.figures.f.workload', unit: 'card', value: several ? { id: card.id, box: card.box, name: card.name } : label(card) },
      { labelKey: 'chat.figures.f.status', unit: 'status', value: places.map((p) => p.status).reduce(worse) },
      { labelKey: 'insights.reliability.colBytes', unit: 'bytes', value: own.bytes },
      { labelKey: 'metric.RETRANSMISSIONS', unit: 'count', value: own.retransmissions },
      { labelKey: 'chat.figures.f.rate', unit: 'rate', value: retransRate(own) },
      { labelKey: 'metric.TIMEOUTS', unit: 'count', value: own.timeouts },
      { labelKey: 'chat.figures.f.timeoutRate', unit: 'rate', value: timeoutRate(own) },
      ...(member ? several ? [] : [
        { labelKey: 'chat.figures.f.group', unit: 'card' as const, value: label(card) },
        { labelKey: 'chat.figures.f.members', unit: 'count' as const, value: card.memberCount },
        { labelKey: 'chat.figures.f.groupBytes', unit: 'bytes' as const, value: group.bytes },
        { labelKey: 'chat.figures.f.groupRate', unit: 'rate' as const, value: retransRate(group) },
      ] : [
        { labelKey: 'chat.figures.f.inside', unit: 'bytes' as const, value: inside.bytes },
        ...(inside.retransmissions ? [{ labelKey: 'chat.figures.f.insideRetrans', unit: 'count' as const, value: inside.retransmissions }] : []),
        ...(inside.timeouts ? [{ labelKey: 'chat.figures.f.insideTimeouts', unit: 'count' as const, value: inside.timeouts }] : []),
      ]),
    ],
    tables: [
      ...(several ? [cardTable('places', 'insights.reliability.colEntity', places)] : []),
      // Behind a problem are the peers with errors, which are not always those with the most traffic.
      ...(problems ? [cardTable('peersErrors', 'chat.figures.c.peer', failing.sort(byNumber(errors, volume)))] : []),
      ...(problems && peers.length === 1 ? [] : [cardTable('peers', 'chat.figures.c.peer', peers.sort(byNumber(volume)))]),
    ],
    // The name says more in an address, but of several cards it opens the one with the most traffic.
    href: withQuery('/topology', { range, category: active(category) ?? undefined, cluster: clusterParam(ctx), focus: homonyms(card) > 1 || several
      ? card.id : [card.box.name, member?.name ?? card.name].filter(Boolean).join('/') }),
  };
}

async function dnsFigures(ctx: Context): Promise<Part | null> {
  const { cluster } = ctx.filters;
  const answer = await ctx.read<DnsAggregate>(dns, withQuery('', { cluster: active(cluster) ?? undefined }));
  const { failures, topDomains, latency: ms, bySource, cycleTs, minutes } = answer;
  const href = withQuery('/insights', { tab: 'dns', cluster: clusterParam(ctx) });
  const state = dnsState(answer, cluster);
  if (state === 'uncollected' || state === 'quiet') {
    return { period: 'latest', namespace: null, category: null, facts: [], tables: [], href,
      notes: [state === 'quiet' ? { key: 'dns.noQueries', params: { minutes: minutes ?? 0 } } : { key: 'dns.notCollected' }] };
  }
  if (state === 'off' || (failures.length === 0 && topDomains.length === 0)) return null;
  const failed = (f: DnsAggregate['failures'][number]) => f.nxdomain + f.servfail;
  const clusters = (answer.byCluster ?? []).filter((c) => c.cluster !== null);
  const timed = ms.count ? dnsTimedIn(answer, clusterNames(process.env.MONITORS)) : [];
  return {
    period: 'latest', namespace: null, category: null,
    notes: [
      ...(dnsFromResolver(answer) ? [{ key: 'dns.resolverOnly' }] : []),
      ...(timed.length ? [{ key: 'dns.timed', params: { names: timed.join(', ') } }] : []),
      ...(answer.cut ? [{ key: 'dns.cut' }] : []),
    ],
    facts: [
      { labelKey: 'chat.figures.f.collected', unit: 'time', value: cycleTs ?? null },
      ...(ms.count ? [{ labelKey: 'chat.figures.f.dnsP50', unit: 'millis' as const, value: ms.p50 },
        { labelKey: 'chat.figures.f.dnsP95', unit: 'millis' as const, value: ms.p95 }] : []),
      ...(bySource?.coredns.count ? [{ labelKey: 'chat.figures.f.coreDnsFailRate', unit: 'share' as const, value: bySource.coredns.failRate }] : []),
      ...(bySource?.resolver.count ? [{ labelKey: 'chat.figures.f.resolverFailRate', unit: 'share' as const, value: bySource.resolver.failRate }] : []),
    ],
    tables: [
      ...(clusters.length > 1 ? [table('dnsClusters', [...clusters].sort(byNumber((c) => c.count)), [
        [column('filter.cluster', 'text'), (c) => c.cluster], [column('chat.figures.c.queries', 'count'), (c) => c.count],
        [column('insights.dns.failRate', 'share'), (c) => c.failRate],
        [column('dns.byCluster.source', 'text'), (c) => (c.source === 'coredns' ? 'CoreDNS' : 'Route 53 Resolver')]], false, 10)] : []),
      table('dnsFailures', [...failures].sort(byNumber(failed, (f) => f.failRate)), [
        [column('chat.figures.c.source', 'label'), (f) => f.label], [column('chat.figures.c.failures', 'count'), failed],
        [column('chat.figures.c.queries', 'count'), (f) => f.total], [column('insights.dns.failRate', 'share'), (f) => f.failRate]]),
      table('dnsDomains', [...topDomains].sort(byNumber((d) => d.count)), [
        [column('chat.figures.c.domain', 'text'), (d) => d.name], [column('chat.figures.c.queries', 'count'), (d) => d.count]], true),
    ],
    href,
  };
}

async function collectionFigures(ctx: Context): Promise<Part | null> {
  const { read, focus, filters: { cluster } } = ctx;
  const [{ cycleTs, ageSeconds, stats }, list] = await Promise.all([
    read<StatusPayload>(status), read<{ monitors: MonitorListItem[] }>(monitors, withQuery('', { cluster: active(cluster) ?? undefined })),
  ]);
  if (!cycleTs) return null;
  const measured = (m: MonitorListItem, value: number) => (m.noData ? null : value);
  return {
    period: 'latest', namespace: null, category: null, sources: ['dynamodb', 'cloudwatch'],
    facts: [
      { labelKey: 'chat.figures.f.collected', unit: 'time', value: cycleTs },
      { labelKey: 'chat.figures.f.age', unit: 'age', value: ageSeconds },
      { labelKey: 'chat.figures.f.queries', unit: 'text', value: stats ? `${stats.succeeded}/${stats.started}` : null },
    ],
    // The monitor that is meant, then the degraded ones: they can have little traffic.
    tables: [table('monitorsHour', [...list.monitors].sort(byNumber((m) => Number(focus.includes(m.name)), (m) => m.nhi ?? 0)), [
      [column('chat.figures.c.monitor', 'text'), (m) => m.name], [column('chat.figures.c.health', 'health'), (m) => m.nhi],
      [BYTES, (m) => measured(m, m.dataTransferred)], [RETRANS, (m) => measured(m, m.retransmissions)], [TIMEOUTS, (m) => measured(m, m.timeouts)]])],
    notes: [{ key: 'chat.figures.overlap' }, ...(cluster === 'all' ? [] : [{ key: 'chat.figures.collectionAll' }])],
    href: withQuery('/monitors', { cluster: clusterParam(ctx) }),
  };
}

/** Kinds that show one period only, and the range of a question that means it. */
const FIXED: Partial<Record<FigureKind, TimeRange | null>> = { attention: '1h', collection: '1h', dns: null };

const READERS: Record<Exclude<FigureKind, 'none'>, (ctx: Context) => Promise<Part | null>> = {
  ...PAGE_READERS,
  attention: attentionFigures, reliability: reliabilityFigures, latency: latencyFigures, cost: costFigures,
  changes: changeFigures, traffic: trafficFigures, workload: workloadFigures, dns: dnsFigures, collection: collectionFigures,
};

/** Kinds that show no values of one namespace. */
const NO_NAMESPACE: FigureKind[] = ['dns', 'collection'];

/** The filters that count for the values; null when the pages cannot serve what the question asks for. */
async function scopeOf(kind: FigureKind, question: string, view: ChatView, read: Read): Promise<Scope | null> {
  const { nodes } = await read<TopologySnapshot>(topology);
  const names = [...new Set(nodes.map((n) => n.namespace).filter((ns) => ns !== undefined))];
  if (names.length && namesUnknownNamespace(question, names)) return null;
  const collected = clusterNames(process.env.MONITORS);
  const clusters = collected.length > 1 ? collected : []; // a single one is never chosen
  if (clusters.length && namesUnknownCluster(question, clusters)) return null;
  // The two ends of a connection may stand in two namespaces or two clusters, which no filter of a page
  // can serve, and the names of the targets say where they are.
  const scope = readScope(question, view, names, clusters) ?? (kind === 'workload'
    ? readScope(question, { ...view, namespace: 'all' }, [], clusters) ?? readScope(question, { ...view, namespace: 'all', cluster: 'all' }, [])
    : null);
  if (!scope || (kind in FIXED && scope.rangeNamed && scope.range !== FIXED[kind])) return null;
  return scope.namespaceNamed && NO_NAMESPACE.includes(kind) ? null : scope;
}

/**
 * The cluster that the targets of a button say themselves, whatever the page has chosen: `name@cluster`, or
 * the one of a monitor. null: they say nothing.
 */
function clusterOfFocus({ focus, view }: FiguresRequest): string | null {
  const config = parseMonitorConfig(process.env.MONITORS);
  const named = new Set(focus.map((name) => splitCluster(name).cluster).filter((c) => c !== null && config.some((m) => m.cluster === c)));
  if (named.size) return named.size === 1 ? [...named][0] : 'all';
  const monitor = config.find((m) => focus.includes(m.name));
  return monitor && monitor.cluster !== view.cluster ? 'all' : null;
}

async function build(request: FiguresRequest, over: AbortSignal): Promise<Figures | null> {
  const { kind, question, view } = request;
  if (kind === 'none' || question.length > MAX_QUESTION) return null;
  const read = reader(over);
  const scope = request.exact ? { ...view, rangeNamed: false, wider: false, namespaceNamed: false, clusterNamed: false }
    : await scopeOf(kind, question, view, read);
  if (!scope) return null;
  const { range, namespace, category } = scope;
  const cluster = clusterOfFocus(request) ?? scope.cluster;
  // One that is not collected (any more) has no values, and those of the others are no answer.
  if (cluster !== 'all' && !clusterNames(process.env.MONITORS).includes(cluster)) return null;
  const part = await READERS[kind]({ ...request, scope, read, filters: { ...DEFAULT_FILTERS, range, namespace, category, cluster } });
  return part && {
    kind, period: range, namespace: active(namespace), category: active(category), cluster: active(cluster), facts: [], sources: ['dynamodb'], ...part,
    filters: { range, namespace: part.namespace === null ? view.namespace : namespace,
      category: part.category === null ? view.category : category,
      cluster: part.cluster === null ? view.cluster : cluster },
    notes: [...(scope.wider ? [{ key: 'chat.figures.wider' }] : []), ...(part.notes ?? [])],
  };
}

/** Never throws: without figures the question is answered as it was before there were any. */
export async function readFigures({ signal, ...request }: FiguresRequest): Promise<FiguresEvent> {
  const start = Date.now();
  const over = new AbortController();
  let end = () => {};
  const ended = new Promise<{ state: 'timeout'; figures: null }>((resolve) => {
    end = () => {
      over.abort();
      resolve({ state: 'timeout', figures: null });
    };
  });
  const timer = setTimeout(end, request.kind === 'report' ? REPORT_TIMEOUT_MS : TIMEOUT_MS);
  signal?.addEventListener('abort', end);
  const result = await Promise.race([
    build(request, over.signal).then(
      (figures) => ({ state: figures ? 'shown' as const : 'none' as const, figures }),
      (e) => {
        if (!over.signal.aborted) console.error(`[api/ai] figures (${request.kind}) failed:`, e);
        return { state: 'error' as const, figures: null };
      },
    ),
    ended,
  ]);
  clearTimeout(timer);
  signal?.removeEventListener('abort', end);
  return { ...result, ms: Date.now() - start };
}
