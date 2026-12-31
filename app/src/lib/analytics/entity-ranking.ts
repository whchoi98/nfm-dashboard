// Per-role rankings for the operations home. Pure functions, no I/O.
// Consumed by /api/home; browser code also imports parseHomeView/HOME_VIEWS,
// so nothing here may import ddb, cw-metrics or cw-alarms at runtime.
import type { DestCategory, EndpointInfo, FlowEdge, MetricName, TraversedComponent } from '../types';
import { withCluster } from '../cluster-name';
import { componentName } from '../component-name';
import { bucketGrouper, errorRateSeries, type ErrorRatePoint } from '../overview-metrics';
import { ratePerGb } from './aggregate';
import { bytesToUsd } from './cost';
import { savingsHint } from './cost-explorer';
import { concentration } from './dependencies';
import { efficiencyLens } from './efficiency';
import { reliabilityLens } from './reliability';

const DEFAULT_LIMIT = 8;
/** Present on almost every path, so they do not tell paths apart. */
const UBIQUITOUS_COMPONENTS = new Set(['AWS::EC2::Instance', 'AWS::EC2::NetworkInterface']);

export type HomeView = 'infra' | 'network' | 'kubernetes';
export const HOME_VIEWS: readonly HomeView[] = ['infra', 'network', 'kubernetes'];

export function parseHomeView(v: string | null | undefined): HomeView | null {
  return HOME_VIEWS.includes(v as HomeView) ? (v as HomeView) : null;
}

export type EntityRefKind = 'service' | 'pod' | 'instance' | 'ip' | 'unknown';
export interface EntityRef { key: string; name: string; kind: EntityRefKind; namespace: string | null }

/** service → pod → instance ID → IP. Never 'unknown/…'; name is '?' when nothing is known. The cluster as in entityKey. */
export function entityRef(e: EndpointInfo): EntityRef {
  const namespace = e.podNamespace || null;
  const scoped = (name: string) => withCluster(namespace ? `${namespace}/${name}` : name, e.cluster);
  const [kind, name]: [EntityRefKind, string] =
    e.serviceName ? ['service', scoped(e.serviceName)]
    : e.podName ? ['pod', scoped(e.podName)]
    : e.instanceId ? ['instance', e.instanceId]
    : e.ip ? ['ip', e.ip]
    : ['unknown', '?'];
  return { key: `${kind}:${name}`, name, kind, namespace };
}

export interface RankRow {
  key: string; name: string; sub: string | null; namespace: string | null;
  total: number; aux: { kind: 'share' | 'perGb'; value: number } | null;
  spark: number[];
  /** Path rankings only: the flow with the most of the ranked metric, for /paths?edge=. */
  edgeHash?: string;
}
export interface Ranking { rows: RankRow[]; excludedShare: number | null } // 0..1, null when the window has no bytes
export interface TrendAxis { length: number; indexOf(bucket: string): number | null }

/**
 * The points of a trend line: only buckets the window actually holds, so a
 * cycle that was never collected does not read as a drop to 0. Grouped by hour
 * above 3h (bucketGrouper).
 */
export function trendAxis(flows: FlowEdge[], buckets: number, now: number): TrendAxis {
  const pointOf = bucketGrouper(buckets, now);
  const points = new Set<string>();
  for (const f of flows) {
    const point = pointOf(f.bucket);
    if (point !== null) points.add(point);
  }
  const index = new Map([...points].sort().map((point, i) => [point, i]));
  return {
    length: index.size,
    indexOf: (bucket) => {
      const point = pointOf(bucket);
      return point === null ? null : (index.get(point) ?? null);
    },
  };
}

/** What a flow counts toward in one ranking. */
type Target = Pick<RankRow, 'key' | 'name' | 'sub' | 'namespace'>;

interface Slot extends Target { total: number; bytes: number; spark: number[]; byEdge: Map<string, number> }

const add = <K>(sums: Map<K, number>, key: K, value: number) => sums.set(key, (sums.get(key) ?? 0) + value);

/** The edge with the largest sum; equal sums go to the smaller hash, whatever the input order. */
const heaviestEdge = (byEdge: Map<string, number>): string =>
  [...byEdge].reduce((best, next) =>
    next[1] > best[1] || (next[1] === best[1] && next[0] < best[0]) ? next : best)[0];

const byName = (x: { name: string; key: string }, y: { name: string; key: string }) =>
  x.name.localeCompare(y.name) || x.key.localeCompare(y.key);

/**
 * One pass over the window: sum `metric` into every target of each flow (a
 * flow counts once per target, so targetsOf must not repeat a key).
 * excludedShare is the share of all bytes in flows without any target.
 */
function rank(
  flows: FlowEdge[],
  axis: TrendAxis,
  limit: number,
  targetsOf: (f: FlowEdge) => Target[],
  metric: MetricName = 'DATA_TRANSFERRED',
  auxKind: 'share' | 'perGb' = 'share',
  linkEdges = false,
): Ranking {
  const slots = new Map<string, Slot>();
  let allBytes = 0;
  let excludedBytes = 0;
  for (const f of flows) {
    const isBytes = f.metric === 'DATA_TRANSFERRED';
    const counted = f.metric === metric;
    // Bytes are always read: they make up excludedShare and the perGb rate.
    if (!counted && !isBytes) continue;
    const targets = targetsOf(f);
    if (isBytes) {
      allBytes += f.value;
      if (targets.length === 0) excludedBytes += f.value;
    }
    const i = counted ? axis.indexOf(f.bucket) : null;
    for (const target of targets) {
      let slot = slots.get(target.key);
      if (!slot) {
        slot = { ...target, total: 0, bytes: 0, spark: new Array<number>(axis.length).fill(0), byEdge: new Map() };
        slots.set(target.key, slot);
      }
      // Not every flow of an endpoint carries its AZ.
      slot.sub ??= target.sub;
      if (isBytes) slot.bytes += f.value;
      if (counted) {
        slot.total += f.value;
        if (linkEdges) add(slot.byEdge, f.edgeHash, f.value);
        if (i !== null) slot.spark[i] += f.value;
      }
    }
  }

  const auxOf = (s: Slot): RankRow['aux'] => {
    if (auxKind === 'share') return allBytes > 0 ? { kind: 'share', value: s.total / allBytes } : null;
    // Without bytes there is no rate; 0 would read as healthy.
    return s.bytes > 0 ? { kind: 'perGb', value: ratePerGb(s.total, s.bytes) } : null;
  };
  const rows = [...slots.values()]
    .filter((s) => s.total > 0)
    .sort((x, y) => y.total - x.total || byName(x, y))
    .slice(0, limit)
    .map((s) => ({ key: s.key, name: s.name, sub: s.sub, namespace: s.namespace, total: s.total,
      aux: auxOf(s), spark: s.spark, ...(linkEdges && { edgeHash: heaviestEdge(s.byEdge) }) }));
  return { rows, excludedShare: allBytes > 0 ? excludedBytes / allBytes : null };
}

const plain = (key: string, sub: string | null = null, namespace: string | null = null): Target =>
  ({ key, name: key, sub, namespace });

/** Targets of the two ends, merged when both are the same one. */
function ends(f: FlowEdge, targetOf: (e: EndpointInfo) => Target | null): Target[] {
  const a = targetOf(f.a);
  const b = targetOf(f.b);
  if (a && b) return a.key === b.key ? [{ ...a, sub: a.sub ?? b.sub }] : [a, b];
  return a ? [a] : b ? [b] : [];
}

export function rankInstances(flows: FlowEdge[], axis: TrendAxis, limit = DEFAULT_LIMIT): Ranking {
  return rank(flows, axis, limit, (f) =>
    ends(f, (e) => (e.instanceId ? plain(e.instanceId, e.az ?? null) : null)));
}

export function rankNamespaces(flows: FlowEdge[], axis: TrendAxis, limit = DEFAULT_LIMIT): Ranking {
  return rank(flows, axis, limit, (f) =>
    ends(f, (e) => (e.podNamespace ? plain(e.podNamespace, null, e.podNamespace) : null)));
}

/** A flow's endpoint pair. The stored a/b order is not a direction, so the two are sorted. */
function pathOf(f: FlowEdge): Target {
  const [x, y] = [entityRef(f.a), entityRef(f.b)].sort(byName);
  return { key: `${x.key}|${y.key}`, name: `${x.name} ↔ ${y.name}`, sub: null, namespace: null };
}

export function rankRetransPaths(flows: FlowEdge[], axis: TrendAxis, limit = DEFAULT_LIMIT): Ranking {
  return rank(flows, axis, limit, (f) => [pathOf(f)], 'RETRANSMISSIONS', 'perGb', true);
}

function componentTarget(c: TraversedComponent): Target | null {
  if (c.componentType && UBIQUITOUS_COMPONENTS.has(c.componentType)) return null;
  const name = componentName(c);
  const key = c.componentId || c.componentArn || `${c.componentType}|${name}`;
  return { key, name, sub: c.componentType ?? null, namespace: null };
}

export function rankComponents(flows: FlowEdge[], axis: TrendAxis, limit = DEFAULT_LIMIT): Ranking {
  return rank(flows, axis, limit, (f) => {
    const targets: Target[] = [];
    for (const c of f.traversedConstructs ?? []) {
      const target = componentTarget(c);
      // A path has a handful of hops, so a linear look-up is enough.
      if (target && !targets.some((t) => t.key === target.key)) targets.push(target);
    }
    return targets;
  });
}

export function rankCategories(flows: FlowEdge[], axis: TrendAxis, limit = DEFAULT_LIMIT): Ranking {
  return rank(flows, axis, limit, (f) => [plain(f.category)]);
}

export interface AzMatrix { cells: { a: string; b: string; bytes: number }[]; sameAzShare: number | null; unknownShare: number | null }

/** Bytes per unordered AZ pair, cells sorted by a then b (the heatmap keeps this order). */
export function azMatrix(flows: FlowEdge[]): AzMatrix {
  const cells = new Map<string, AzMatrix['cells'][number]>();
  let all = 0;
  let same = 0;
  let unknown = 0;
  for (const f of flows) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    all += f.value;
    if (!f.a.az || !f.b.az) { unknown += f.value; continue; }
    const [a, b] = f.a.az <= f.b.az ? [f.a.az, f.b.az] : [f.b.az, f.a.az];
    if (a === b) same += f.value;
    const key = `${a}|${b}`;
    let cell = cells.get(key);
    if (!cell) { cell = { a, b, bytes: 0 }; cells.set(key, cell); }
    cell.bytes += f.value;
  }
  return {
    cells: [...cells.values()].sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b)),
    sameAzShare: all > 0 ? same / all : null,
    unknownShare: all > 0 ? unknown / all : null,
  };
}

export interface BilledPath { key: string; name: string; usd: number; bytes: number; hint: string; edgeHash: string }

/** Endpoint pairs with the largest transfer charge; the hint follows the pair's dominant billed category. */
export function billedPaths(flows: FlowEdge[], limit = DEFAULT_LIMIT): BilledPath[] {
  const paths = new Map<string, Target & { usd: number; bytes: number; byCategory: Map<DestCategory, number>; byEdge: Map<string, number> }>();
  for (const f of flows) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    const usd = bytesToUsd(f.value, f.category);
    if (usd <= 0) continue;
    const target = pathOf(f);
    let path = paths.get(target.key);
    if (!path) { path = { ...target, usd: 0, bytes: 0, byCategory: new Map(), byEdge: new Map() }; paths.set(target.key, path); }
    path.usd += usd;
    path.bytes += f.value;
    add(path.byCategory, f.category, f.value);
    add(path.byEdge, f.edgeHash, usd);
  }
  return [...paths.values()]
    .sort((x, y) => y.usd - x.usd || byName(x, y))
    .slice(0, limit)
    .map((p) => {
      const [category] = [...p.byCategory].reduce((best, next) => (next[1] > best[1] ? next : best));
      return { key: p.key, name: p.name, usd: p.usd, bytes: p.bytes, hint: savingsHint(category),
        edgeHash: heaviestEdge(p.byEdge) };
    });
}

interface HomeBase { buckets: number; errorRates: ErrorRatePoint[] }
export type HomePayload =
  | (HomeBase & { view: 'infra'; monthlyUsd: number; billedRatio: number; instances: Ranking; az: AzMatrix; billed: BilledPath[] })
  | (HomeBase & { view: 'network'; topShare: number; breachCount: number; retransPaths: Ranking; components: Ranking; categories: Ranking })
  | (HomeBase & { view: 'kubernetes'; namespaces: Ranking });

/**
 * Summary and rankings of one view over an already filtered flows window.
 * `axis` says which buckets were collected: build it from the unfiltered window,
 * so that traffic which stopped under a filter shows as 0.
 */
export function homeLens(
  flows: FlowEdge[],
  opts: { view: HomeView; buckets: number; windowSeconds: number; now: number; axis?: TrendAxis },
): HomePayload {
  const { view, buckets, windowSeconds, now } = opts;
  // errorRates deliberately does not follow the axis: a rate per GB is undefined
  // without traffic, so buckets with no matching flow stay out of the series.
  const base: HomeBase = { buckets, errorRates: errorRateSeries(flows, { buckets, now }) };
  const axis = opts.axis ?? trendAxis(flows, buckets, now);
  switch (view) {
    case 'infra': {
      const { monthlyUsdRunRate, billedRatio } = efficiencyLens(flows, { windowSeconds });
      return { ...base, view, monthlyUsd: monthlyUsdRunRate, billedRatio,
        instances: rankInstances(flows, axis), az: azMatrix(flows), billed: billedPaths(flows) };
    }
    case 'network':
      return { ...base, view, topShare: concentration(flows).topShare,
        breachCount: reliabilityLens(flows).breaches.length,
        retransPaths: rankRetransPaths(flows, axis), components: rankComponents(flows, axis),
        categories: rankCategories(flows, axis) };
    case 'kubernetes':
      return { ...base, view, namespaces: rankNamespaces(flows, axis) };
  }
}
