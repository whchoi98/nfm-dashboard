// "Needs attention now" for the operations home. Pure functions, no I/O.
// /api/attention runs attentionItems; browser code merges the result with the
// alerts feed through buildAttentionView, so only types may be imported from
// server modules (cw-alarms, cw-metrics, ddb).
import type { AlertEvent } from '../alerts';
import { withCluster, withoutCluster } from '../cluster-name';
import type { AlarmState } from '../cw-alarms';
import type { CycleStats, EndpointInfo, FlowEdge, MetricName } from '../types';
import { entitiesOf, entityKey, MIN_JUDGED_BYTES, RETRANS_RATE_DANGER } from './aggregate';
import { detectAnomalies, type AnomalyOpts } from './anomalies';
import { compositeConditions } from './composite-conditions';
import { entityRef, type EntityRef, type EntityRefKind } from './entity-ranking';
import { clustersByKey } from './target-groups';

export type AttentionSignalKind = 'retrans' | 'timeout' | 'spike' | 'missing' | 'composite' | 'alarm' | 'nhi';
export interface AttentionSignal {
  kind: AttentionSignalKind; metric: MetricName | null; severity: 'critical' | 'warn';
  value: number | null; baseline: number | null; changePct: number | null;
  /** Of a rate: the events and the traffic that it is made of. */
  events?: number; bytes?: number;
}
export interface AttentionItem {
  key: string; name: string; kind: EntityRefKind | 'alarm' | 'monitor'; namespace: string | null;
  severity: 'critical' | 'warn'; magnitude: number; signals: AttentionSignal[];
  /** The clusters whose monitors report it; missing when it is known only from a monitor of VPCs. */
  clusters?: string[];
}

/**
 * Bytes an entity must have moved in one of the two hours for its rates and changes
 * to be reported: over a few MB, a single event already breaks a per-GB threshold.
 */
export const ATTENTION_MIN_BYTES = MIN_JUDGED_BYTES;

/** Bytes an entity must have moved in the prior window for its absence to be reported. */
export const MISSING_MIN_BYTES = 50e6;

const SEVERITY_RANK = { critical: 0, warn: 1 };

const byUrgency = (x: AttentionItem, y: AttentionItem) =>
  SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] ||
  y.signals.length - x.signals.length ||
  y.magnitude - x.magnitude ||
  x.name.localeCompare(y.name) ||
  x.key.localeCompare(y.key);

/** When one label stands for several refs, the most specific kind wins. */
const KIND_RANK: Record<EntityRefKind, number> = { service: 0, pod: 1, instance: 2, ip: 3, unknown: 4 };

/**
 * The lenses label endpoints by entityKey(e, 'service'), which knows no instance
 * ID. Built over both windows: flows of one endpoint do not all carry the ID. An
 * instance is also found by its ID, the key that entitiesOf gives it. The 'unknown' label is left out, as it lumps unrelated endpoints together.
 */
export function refsByLabel(flows: FlowEdge[]): Map<string, EntityRef> {
  const refs = new Map<string, EntityRef>();
  for (const f of flows) {
    for (const e of [f.a, f.b]) {
      const label = entityKey(e, 'service');
      if (label === 'unknown') continue;
      const ref = entityRef(e);
      const kept = refs.get(label);
      if (!kept || KIND_RANK[ref.kind] < KIND_RANK[kept.kind]) refs.set(label, ref);
      if (ref.kind === 'instance' && !refs.has(ref.name)) refs.set(ref.name, ref);
    }
  }
  return refs;
}

/** Bytes per entity; a flow counts once per entity. */
function bytesByRef(flows: FlowEdge[], keysOf: (e: EndpointInfo) => (string | undefined)[]): Map<string, number> {
  const bytes = new Map<string, number>();
  for (const f of flows) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    for (const key of new Set([...keysOf(f.a), ...keysOf(f.b)])) {
      if (key) bytes.set(key, (bytes.get(key) ?? 0) + f.value);
    }
  }
  return bytes;
}

const podKey = (e: EndpointInfo) => withCluster(`pod:${e.podNamespace ?? ''}/${e.podName}`, e.cluster);

/**
 * Many flows carry no Kubernetes names, so a service whose workload still moves
 * bytes must not read as gone. Maps the pods and IPs that the given flows name
 * to their services, and returns the services of an endpoint that lacks the name.
 */
function servicesOfUnnamed(flows: FlowEdge[]): (e: EndpointInfo) => string[] {
  const services = new Map<string, Set<string>>();
  for (const f of flows) {
    for (const e of [f.a, f.b]) {
      if (!e.serviceName) continue;
      const { key } = entityRef(e);
      for (const workload of [e.podName && podKey(e), e.ip && `ip:${e.ip}`]) {
        if (workload) services.set(workload, (services.get(workload) ?? new Set()).add(key));
      }
    }
  }
  return (e) => {
    if (e.serviceName) return [];
    // A pod name decides alone: its IP may have belonged to another pod before.
    return [...(services.get(e.podName ? podKey(e) : `ip:${e.ip}`) ?? [])];
  };
}

/** How far past its bar a signal is, to compare signals of different kinds. */
function magnitudeOf(s: AttentionSignal): number {
  const value = s.value ?? 0;
  const baseline = s.baseline ?? 0;
  return s.kind === 'missing' ? baseline / MISSING_MIN_BYTES : value / Math.max(baseline, 1e-9);
}

/** Entities that broke a threshold, spiked, met composite conditions or stopped being observed. */
export function attentionItems(current: FlowEdge[], prior: FlowEdge[], opts: AnomalyOpts): AttentionItem[] {
  const refs = refsByLabel([...current, ...prior]);
  const items = new Map<string, AttentionItem>();

  const add = (ref: EntityRef | undefined, signal: AttentionSignal) => {
    if (!ref) return;
    let item = items.get(ref.key);
    if (!item) {
      item = { ...ref, severity: 'warn', magnitude: 0, signals: [] };
      items.set(ref.key, item);
    }
    // A label can be a pod in one flow and a service in another.
    const same = item.signals.findIndex((s) => s.kind === signal.kind && s.metric === signal.metric);
    if (same < 0) item.signals.push(signal);
    else if (magnitudeOf(signal) > magnitudeOf(item.signals[same])) item.signals[same] = signal;
    if (signal.severity === 'critical') item.severity = 'critical';
    item.magnitude = Math.max(item.magnitude, magnitudeOf(signal));
  };

  const entities = entitiesOf(current, prior);
  const own = (e: EndpointInfo) => refs.get(entityKey(e, 'service'))?.key;
  const moved = bytesByRef(current, (e) => [own(e)]);
  const before = bytesByRef(prior, (e) => [own(e)]);
  /** By the larger of the two hours, so that a collapse of traffic does not hide the entity. */
  const busy = (label: string) => {
    const ref = refs.get(label);
    return ref && Math.max(moved.get(ref.key) ?? 0, before.get(ref.key) ?? 0) >= ATTENTION_MIN_BYTES ? ref : undefined;
  };

  // Its clusters are found below, for the items.
  for (const a of detectAnomalies(current, prior, { ...opts, clusterOf: undefined }, entities)) {
    add(busy(a.key), {
      kind: a.kind, metric: a.metric, severity: a.severity, value: a.value, baseline: a.baseline,
      // A spike requires a prior above 0.
      changePct: a.kind === 'spike' ? ((a.value - a.baseline) / a.baseline) * 100 : null,
      ...(a.events === undefined ? {} : { events: a.events, bytes: a.bytes }),
    });
  }
  for (const row of compositeConditions(current, prior, opts.skip, entities)) {
    add(busy(row.key), {
      kind: 'composite', metric: null, severity: row.severity,
      value: row.retransRate, baseline: RETRANS_RATE_DANGER, changePct: row.volumeDeltaPct,
    });
  }

  // An empty current window means collection stopped, not that everything vanished.
  if (current.length > 0) {
    const carried = servicesOfUnnamed(prior);
    // A named flow is labelled by its name, yet its instance is still moving bytes.
    const instance = (e: EndpointInfo) =>
      e.instanceId ? entityRef({ instanceId: e.instanceId }).key : undefined;
    const now = bytesByRef(current, (e) => [own(e), instance(e), ...carried(e)]);
    const skipped = new Set([...refs].filter(([label]) => opts.skip?.(label)).map(([, ref]) => ref.key));
    for (const ref of new Map([...refs.values()].map((r) => [r.key, r])).values()) {
      // Pod names change on a rollout and IPs are reused, so their absence says nothing.
      if (ref.kind !== 'service' && ref.kind !== 'instance') continue;
      if (skipped.has(ref.key)) continue;
      const baseline = before.get(ref.key) ?? 0;
      if (baseline < MISSING_MIN_BYTES || (now.get(ref.key) ?? 0) > 0) continue;
      add(ref, { kind: 'missing', metric: 'DATA_TRANSFERRED', severity: 'warn', value: 0, baseline, changePct: -100 });
    }
  }

  if (opts.clusterOf) {
    const listed = (e: EndpointInfo) => { const key = own(e); return key && items.has(key) ? key : undefined; };
    for (const [key, clusters] of clustersByKey([...current, ...prior], listed, opts.clusterOf)) items.get(key)!.clusters = clusters;
  }
  return [...items.values()].sort(byUrgency);
}

export interface AlertsPayload { alarms: AlarmState[]; events: AlertEvent[]; unavailable: string[] }
export type SourceState = 'loading' | 'ok' | 'failed';
export interface AttentionView {
  items: AttentionItem[]; hidden: number;
  /** 'empty' only when every source was checked and nothing was hidden; 'silent': the chosen cluster has no data. */
  notice: 'loading' | 'empty' | 'stale' | 'failed' | 'silent' | null;
  alertsFailed: boolean;
  /** Some, not all, queries of the last collection failed. */
  failedQueries: { failed: number; started: number } | null;
  /** The two hours were too incomplete to compare, so no change was looked for. */
  notCompared: boolean;
  /** Of all clusters, those for which that holds although the others were compared. */
  lacking: string[];
  /** The clusters without any data of the last hour: of all, or the chosen one. */
  silent: string[];
  /** Alarms are still loading and no notice says so. */
  alertsLoading: boolean;
}

/** An ALARM alarm or a degraded monitor: critical, and above any measured magnitude. */
function alertItem(kind: 'alarm' | 'monitor', name: string, cluster?: string): AttentionItem {
  return {
    key: `${kind}:${name}`, name, kind, namespace: null, severity: 'critical', magnitude: Number.MAX_SAFE_INTEGER,
    signals: [{ kind: kind === 'alarm' ? 'alarm' : 'nhi', metric: null, severity: 'critical',
      value: null, baseline: null, changePct: null }],
    ...(cluster ? { clusters: [cluster] } : {}),
  };
}

/** What the list shows, given how far each of its three sources got. */
export function buildAttentionView(input: {
  /** `observed`: the last hour holds data; `compared`: both hours were complete enough. For the others see AttentionPayload. */
  flow: { state: SourceState; items: AttentionItem[]; observed: boolean; compared: boolean; notCompared?: string[]; observedIn?: string[] };
  alerts: { state: SourceState; data: AlertsPayload | null };
  status: { state: SourceState; stale: boolean; stats: CycleStats | null };
  namespace: string;
  /** The chosen cluster or 'all', and the ones that are collected. */
  cluster?: string;
  clusters?: string[];
}): AttentionView {
  const { flow, alerts, status, namespace, cluster = 'all', clusters = [] } = input;
  const stale = status.state === 'ok' && status.stale;
  // Held back while the status loads: they would vanish again if collection is delayed.
  const current = stale || status.state === 'loading' ? [] : flow.items;
  // The items of all clusters come here, so that each has the key of its incident.
  const inCluster = (i: AttentionItem) => cluster === 'all' || Boolean(i.clusters?.includes(cluster));
  const shown = current.filter((i) => (namespace === 'all' || i.namespace === namespace) && inCluster(i))
    .map((i) => (cluster === 'all' ? i : { ...i, name: withoutCluster(i.name, cluster) }));
  const alarms = (alerts.data?.alarms ?? [])
    .filter((a) => a.stateValue === 'ALARM').map((a) => alertItem('alarm', a.name));
  const degraded = (alerts.data?.events ?? [])
    .filter((e) => e.kind === 'nhi').map((e) => alertItem('monitor', e.label ?? '', e.cluster));
  const monitors = degraded.filter(inCluster);
  const hidden = current.length - shown.length + degraded.length - monitors.length;
  const items = [...alarms, ...monitors, ...shown].sort(byUrgency);
  const alertsFailed = alerts.state === 'failed' || (alerts.data?.unavailable.length ?? 0) > 0;

  // A cycle whose queries all failed still writes a new cycleTs, so its age says nothing.
  const stats = status.state === 'ok' ? status.stats : null;
  const collectedNothing = stats !== null && stats.started > 0 && stats.succeeded === 0;

  const judged = flow.state === 'ok' && flow.observed && !stale;
  const notCompared = flow.notCompared ?? [];
  // A single cluster is what `observed` is about.
  const asked = cluster !== 'all' ? [cluster] : clusters.length > 1 ? clusters : [];
  const silent = judged && flow.observedIn ? asked.filter((c) => !flow.observedIn!.includes(c)) : [];
  const lacking = judged && cluster === 'all' ? notCompared : [];
  const compared = flow.compared && !notCompared.includes(cluster);

  const notice = ((): AttentionView['notice'] => {
    if (flow.state === 'failed') return 'failed';
    if (stale) return 'stale';
    if (flow.state === 'loading' || status.state === 'loading') return 'loading';
    if (collectedNothing || !flow.observed) return 'failed';
    if (cluster !== 'all' && silent.length > 0) return 'silent';
    if (items.length > 0) return null;
    if (alerts.state === 'loading') return 'loading';
    if (status.state === 'failed') return 'failed';
    const checkedAll = hidden === 0 && !alertsFailed && compared && lacking.length === 0 && silent.length === 0 && (stats?.failed ?? 0) === 0;
    return checkedAll ? 'empty' : null;
  })();

  return {
    items,
    hidden,
    notice,
    alertsFailed,
    failedQueries: stats && !stale && !collectedNothing && stats.failed > 0
      ? { failed: stats.failed, started: stats.started }
      : null,
    notCompared: judged && !compared,
    lacking,
    silent,
    alertsLoading: alerts.state === 'loading' && notice === null,
  };
}
