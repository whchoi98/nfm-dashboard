// Figures of the kinds that only the button of a page asks for (PAGE_KINDS). They take the filters
// of that page as they are, so what the chat shows is what stands on the page.
import type { Anomaly } from '@/lib/analytics/anomalies';
import { lensQuery, rangeToBuckets } from '@/lib/analytics/filters';
import { anomalyTargets } from '@/lib/analytics/target-groups';
import type { MonitorScore, ScorecardResult } from '@/lib/analytics/scorecard';
import type { FigureNote, FigureValue, PageKind } from '@/lib/chat/types';
import { isUnchecked, type ClusterRow, type ClustersPayload } from '@/lib/clusters';
import { reportQuery } from '@/lib/report/period';
import { changeOf, costOf, hasNothing, isIncomplete, lacking, ratesOf, receivedShare, scaleOf } from '@/lib/report/text';
import type { Compared, Ends, PeriodReport } from '@/lib/report/types';
import { DEFAULT_RATES, minBytesFor, judged, problemLinks, type JudgedLink } from '@/lib/topology-map/view';
import type { TopologyMap } from '@/lib/topology-map/build';
import type { CollectionStatus, Coverage, WiResult } from '@/lib/types';
import { contributorLabel, contributorRows, remoteLabel, type WiContributor } from '@/lib/workload';
import { withQuery } from '@/app/home/links';
import { GET as agents } from '../agents/route';
import { GET as scorecard } from '../analytics/scorecard/route';
import { GET as anomalies } from '../anomalies/route';
import { GET as clusters } from '../clusters/route';
import { GET as periodReport } from '../reports/period/route';
import { GET as topologyMap } from '../topology/map/route';
import { GET as workload } from '../workload/route';
import {
  byNumber, BYTES, cardNames, CATEGORY, column, COST, page, RETRANS, STATUS, table, TARGET, TIMEOUTS, type Context, type Part,
} from './figure-parts';

async function mapFigures(ctx: Context): Promise<Part | null> {
  const map = await ctx.read<TopologyMap>(topologyMap, lensQuery(ctx.filters));
  if (map.cards.length === 0) return null;
  const thresholds = { ...DEFAULT_RATES, minBytes: minBytesFor(map.windowSeconds) };
  const { links } = problemLinks(map, thresholds);
  const { label } = cardNames(map);
  const cards = new Map(map.cards.map((c) => [c.id, c]));
  const end = (id: string): FigureValue => { const card = cards.get(id); return card ? label(card) : null; };
  const count = (status: JudgedLink['status']) => links.filter((l) => l.status === status).length;
  const linkTable = (title: string, rows: JudgedLink[]) => table(title, rows, [
    [column('chat.figures.c.end', 'card'), (l) => end(l.a)], [column('chat.figures.c.peer', 'card'), (l) => end(l.b)],
    [STATUS, (l) => l.status], [BYTES, (l) => l.metrics.bytes],
    [RETRANS, (l) => l.metrics.retransmissions], [TIMEOUTS, (l) => l.metrics.timeouts]]);
  return {
    facts: [
      { labelKey: 'chat.figures.f.cards', unit: 'count', value: map.cards.length },
      { labelKey: 'chat.figures.f.links', unit: 'count', value: map.links.length },
      { labelKey: 'chat.figures.f.criticalLinks', unit: 'count', value: count('danger') },
      { labelKey: 'chat.figures.f.warnLinks', unit: 'count', value: count('warn') },
    ],
    tables: [
      linkTable('problemLinks', links),
      linkTable('busyLinks', judged(map, thresholds).sort(byNumber((l) => l.metrics.bytes))),
    ],
    href: page('/topology', ctx),
  };
}

async function anomalyFigures(ctx: Context): Promise<Part | null> {
  const { retrans, timeout, sigma } = ctx.view;
  // The very query of the page, so that both share one entry of the cache.
  const { anomalies: rows, insufficientPrior } = await ctx.read<{ anomalies: Anomaly[]; insufficientPrior?: true }>(
    anomalies, `${lensQuery(ctx.filters)}&retrans=${retrans}&timeout=${timeout}&sigma=${sigma}`);
  const notes = insufficientPrior ? [{ key: 'common.insufficientPrior' }] : [];
  const href = page('/anomalies', ctx);
  // Without a comparison an empty list says nothing about the network.
  if (insufficientPrior && rows.length === 0) return { tables: [], notes, href };
  // Targets, as the page counts them; the table has a row for each of their signals.
  const targets = anomalyTargets(rows);
  const count = (severity: Anomaly['severity']) => targets.filter((a) => a.severity === severity).length;
  return {
    facts: [{ labelKey: 'chat.figures.f.critical', unit: 'count', value: count('critical') },
      { labelKey: 'chat.figures.f.warnings', unit: 'count', value: count('warn') }],
    tables: [table('anomalies', rows, [
      [column('chat.figures.c.severity', 'severity'), (a) => a.severity], [TARGET, (a) => a.label],
      [column('chat.figures.c.measured', 'anomaly'), ({ kind, metric, value, baseline }) => ({ kind, metric, value, baseline })]])],
    notes, href,
  };
}

async function agentFigures({ read }: Context): Promise<Part | null> {
  const { coverage, status } = await read<{ coverage: Coverage | null; status: CollectionStatus | null }>(agents);
  if (!coverage) return null;
  const { standalone, eksNodeCount } = coverage;
  const flag = (value: boolean) => (value ? 1 : 0);
  return {
    period: 'latest', namespace: null, category: null, cluster: null,
    facts: [
      { labelKey: 'overview.eksNodes', unit: 'count', value: eksNodeCount },
      { labelKey: 'overview.standaloneAgents', unit: 'count', value: standalone.length },
      { labelKey: 'chat.figures.f.tagged', unit: 'count', value: standalone.filter((s) => s.tagged).length },
      { labelKey: 'chat.figures.f.policies', unit: 'count', value: standalone.filter((s) => s.policyAttached).length },
      { labelKey: 'chat.figures.f.collected', unit: 'time', value: status?.cycleTs ?? null },
    ],
    tables: [table('agentGaps', standalone.filter((s) => !s.tagged || !s.policyAttached), [
      [column('agents.instanceId', 'text'), (s) => s.instanceId], [column('agents.tagged', 'flag'), (s) => flag(s.tagged)],
      [column('agents.policyAttached', 'flag'), (s) => flag(s.policyAttached)], [column('agents.role', 'text'), (s) => s.roleName ?? null]])],
    href: '/agents',
  };
}

const CONTRIBUTIONS = [['DATA_TRANSFERRED', 'contribTraffic', BYTES], ['RETRANSMISSIONS', 'contribRetrans', RETRANS],
  ['TIMEOUTS', 'contribTimeouts', TIMEOUTS]] as const;

async function contributorFigures({ filters, read }: Context): Promise<Part | null> {
  const { rows, cycleTs } = await read<{ rows: WiResult[]; cycleTs?: string }>(workload);
  const tables = CONTRIBUTIONS.flatMap(([metric, title, value]) => {
    const list = contributorRows(rows, metric, filters.category);
    return list.length === 0 ? [] : [table<WiContributor>(title, list, [
      [CATEGORY, (r) => r.category], [column('chat.figures.c.contributor', 'text'), contributorLabel],
      [column('workload.colAz', 'text'), (r) => r.localAz ?? null],
      [column('workload.colRemote', 'text'), (r) => remoteLabel(r.remoteIdentifier)], [value, (r) => r.value ?? null]])];
  });
  if (tables.length === 0) return null;
  return {
    period: 'latest', namespace: null, cluster: null, tables, href: '/workload',
    facts: [{ labelKey: 'chat.figures.f.collected', unit: 'time', value: cycleTs ?? null }],
  };
}

async function scorecardFigures(ctx: Context): Promise<Part | null> {
  const { monitors, overall, worst } = await ctx.read<ScorecardResult>(scorecard, lensQuery(ctx.filters));
  if (monitors.length === 0) return null;
  const share = (pct: number | null) => (pct === null ? null : pct / 100);
  return {
    sources: ['dynamodb', 'cloudwatch'],
    facts: [{ labelKey: 'chat.figures.f.availability', unit: 'share', value: share(overall.availabilityPct) },
      { labelKey: 'chat.figures.f.score', unit: 'count', value: Math.round(overall.score) }],
    tables: [
      table<MonitorScore>('scores', monitors, [
        [column('chat.figures.c.monitor', 'text'), (m) => m.monitor], [column('insights.scorecard.score', 'count'), (m) => Math.round(m.score)],
        [STATUS, (m) => m.status], [column('insights.scorecard.availability', 'share'), (m) => share(m.nhiAvailabilityPct)],
        [column('insights.scorecard.retransRate', 'perGb'), (m) => m.retransRate],
        [column('insights.scorecard.timeoutRate', 'perGb'), (m) => m.timeoutRate]]),
      table('worstServices', worst, [
        [TARGET, (r) => r.label], [column('insights.scorecard.retransRate', 'perGb'), (r) => r.retransRate],
        [column('insights.scorecard.timeoutRate', 'perGb'), (r) => r.timeoutRate], [BYTES, (r) => r.bytes]], true),
    ],
    href: page('/insights', ctx, { tab: 'scorecard' }),
  };
}

const PAIR = column('report.col.pair', 'ends');
const CHANGE = column('chat.figures.c.change', 'change');
const ends = ({ a, b, addresses }: Ends): Ends => ({ a, b, addresses });

async function reportFigures({ report, read }: Context): Promise<Part | null> {
  const answer = await read<PeriodReport>(periodReport, withQuery('', { ...report }));
  const { period, namespace, cluster, coverage, daily, pairs, actions } = answer;
  if (!daily || hasNothing(answer)) return null;
  const change = (value: Compared<number>) => {
    const share = changeOf(value, scaleOf(period));
    return share === null ? '' : share === 'new' ? null : share * 100;
  };
  const { current, prior } = daily.totals;
  const rates = ratesOf(daily.totals);
  const cost = costOf(daily);
  const notes: FigureNote[] = [
    ...(!coverage || !actions || !pairs ? [{ key: 'chat.figures.partial' }] : []),
    ...(isIncomplete(coverage) ? [{ key: 'chat.figures.gaps' }] : []),
    ...[lacking(answer)].filter((note) => note !== null),
    ...(period.type === 'month' && period.prior ? [{ key: 'report.note.daily' }] : []),
  ];
  const bytesOf = (x: Compared<{ bytes: number }>) => ({ current: x.current.bytes, prior: x.prior && x.prior.bytes });
  return {
    period: { from: period.from, to: period.to }, namespace, category: null, cluster, sources: ['athena'], notes,
    facts: [
      ...(coverage ? [{ labelKey: 'report.received', unit: 'share' as const, value: receivedShare(coverage.buckets.current) }] : []),
      { labelKey: 'chat.figures.f.total', unit: 'bytes', value: current.bytes },
      ...(prior ? [{ labelKey: 'chat.figures.f.totalChange', unit: 'change' as const, value: change(bytesOf(daily.totals)) }] : []),
      { labelKey: 'metric.RETRANSMISSIONS', unit: 'count', value: current.retransmissions },
      { labelKey: 'chat.figures.f.rate', unit: 'rate', value: rates.retransmissions.current },
      { labelKey: 'metric.TIMEOUTS', unit: 'count', value: current.timeouts },
      { labelKey: 'chat.figures.f.timeoutRate', unit: 'rate', value: rates.timeouts.current },
      { labelKey: 'chat.figures.f.cost', unit: 'usd', value: cost.current },
      ...(cost.prior === null ? [] : [{ labelKey: 'chat.figures.f.costChange', unit: 'change' as const, value: change(cost) }]),
    ],
    tables: [
      ...(actions ? [
        { ...table('reportProblems', actions.problems, [
          [PAIR, ends], [column('chat.figures.c.severity', 'severity'), (a) => a.severity], [BYTES, (a) => a.current.bytes],
          [RETRANS, (a) => a.current.retransmissions], [TIMEOUTS, (a) => a.current.timeouts],
          [column('chat.figures.c.badDays', 'count'), (a) => a.badDays]]), total: actions.problemCount },
        { ...table('reportChanges', actions.changes, [
          [PAIR, ends], [column('chat.figures.c.now', 'bytes'), (a) => a.current.bytes],
          [column('chat.figures.c.before', 'bytes'), (a) => a.prior?.bytes ?? null],
          [CHANGE, (a) => change(bytesOf(a))], [COST, (a) => a.usd.current]]), total: actions.changeCount },
      ] : []),
      ...(pairs ? [{ ...table('pairs', pairs.traffic, [
        [PAIR, ends], [BYTES, (p) => p.current.bytes], [CHANGE, (p) => change(bytesOf(p))], [COST, (p) => p.usd.current]]), total: pairs.count }] : []),
    ],
    href: withQuery('/reports', { ...reportQuery(answer) }),
  };
}

/** More rows than elsewhere: the question is which of all clusters comes first. */
const CLUSTER_ROWS = 10;

async function clusterFigures({ view, filters, read }: Context): Promise<Part | null> {
  const { retrans, timeout, sigma } = view;
  const { clusters: rows, metricsAvailable } = await read<ClustersPayload>(
    clusters, `?buckets=${rangeToBuckets(filters.range)}&retrans=${retrans}&timeout=${timeout}&sigma=${sigma}`);
  if (rows.length === 0) return null;
  const checked = rows.filter((c) => !isUnchecked(c));
  const count = (value: 'critical' | 'warn') => (c: ClusterRow) => (isUnchecked(c) ? null : c[value]);
  return {
    namespace: null, category: null, cluster: null, sources: ['dynamodb', 'cloudwatch'],
    facts: [
      { labelKey: 'chat.figures.f.clusters', unit: 'count', value: rows.length },
      { labelKey: 'chat.figures.f.clustersProblem', unit: 'count', value: checked.filter((c) => c.critical + c.warn > 0).length },
      { labelKey: 'chat.figures.f.clustersSilent', unit: 'count', value: rows.length - checked.length },
    ],
    tables: [table('clusters', rows, [
      [column('filter.cluster', 'text'), (c) => c.name], [column('clusters.col.state', 'clusterState'), (c) => c.state],
      [column('anomalies.severity.critical', 'count'), count('critical')], [column('anomalies.severity.warn', 'count'), count('warn')],
      [BYTES, (c) => c.dataTransferred], [RETRANS, (c) => c.retransmissions], [TIMEOUTS, (c) => c.timeouts]], false, CLUSTER_ROWS)],
    notes: [{ key: 'chat.figures.clustersHour' }, ...(metricsAvailable ? [] : [{ key: 'home.kpi.unavailable' }])],
    href: withQuery('/clusters', { range: filters.range }),
  };
}

export const PAGE_READERS: Record<PageKind, (ctx: Context) => Promise<Part | null>> = {
  map: mapFigures, anomalies: anomalyFigures, agents: agentFigures, contributors: contributorFigures,
  scorecard: scorecardFigures, report: reportFigures, clusters: clusterFigures,
};
