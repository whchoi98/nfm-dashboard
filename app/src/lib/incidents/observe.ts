// What one judgement sees: the list of the operations home with what the rules need to know of
// each entry, and the figures that an incident keeps. Pure functions, no I/O.
import { edgeKey, entityKey } from '../analytics/aggregate';
import { DEFAULT_SIGMA } from '../analytics/anomalies';
import { attentionItems, refsByLabel, type AttentionItem } from '../analytics/attention';
import { entityRef } from '../analytics/entity-ranking';
import { notComparable } from '../analytics/comparison';
import { comparable } from '../analytics/filters';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from '../analytics/reliability';
import type { EndpointInfo, FlowEdge } from '../types';
import type {
  FigureConnection, FigureEnd, FigureOthers, HourSums, IncidentFigures, IncidentKind, Rate, RateKind, TargetRef,
} from './types';

/** The hour that is judged, in five-minute buckets; as many before it are its baseline. */
export const HOUR_BUCKETS = 12;
const CONNECTIONS = 5;
const PLACES = 3;
const OPTS = { retransThreshold: DEFAULT_RETRANS_RATE, timeoutThreshold: DEFAULT_TIMEOUT_RATE, sigma: DEFAULT_SIGMA };

export interface Observation extends TargetRef {
  severity: 'critical' | 'warn';
  /** What is critical, and a missing service; empty for a mere warning. */
  kinds: IncidentKind[];
  rates: Partial<Record<RateKind, Rate>>;
  /** Buckets of the last hour with a retransmission or timeout. */
  buckets: number;
  first: string; last: string;
  /** The other end with the most events; of a missing one the end with the most traffic that is missing as well. */
  peer: string | null;
  clusters: string[]; vpcs: string[];
}
export interface Seen {
  observations: Observation[];
  /** Traffic of the last hour; for an instance also that of its pods. */
  bytes: (key: string) => number;
  figures: (keys: string[]) => IncidentFigures;
  observed: boolean; compared: boolean;
}

const add = <K>(sums: Map<K, number>, key: K, value: number) => sums.set(key, (sums.get(key) ?? 0) + value);
/** Keys by falling sum; equal sums by name, whatever the order of the flows. */
const ranked = (sums: Map<string, number>) =>
  [...sums].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([key]) => key);

/** The sums of one entity over one hour. */
class Tally {
  retrans = 0;
  timeouts = 0;
  bytes = 0;
  eventBuckets = new Set<string>();
  trafficBuckets = new Set<string>();
  peers = new Map<string, number>();
  partners = new Map<string, number>();
  clusters = new Map<string, number>();
  vpcs = new Map<string, number>();

  sums(): HourSums {
    return { retrans: this.retrans, timeouts: this.timeouts, bytes: this.bytes, buckets: this.eventBuckets.size };
  }
}

type KeyOf = (e: EndpointInfo) => string | undefined;
type ClusterOf = (monitor: string) => string | null;

function tallies(flows: FlowEdge[], keyOf: KeyOf, clusterOf: ClusterOf): Map<string, Tally> {
  const all = new Map<string, Tally>();
  for (const f of flows) {
    if (f.metric === 'ROUND_TRIP_TIME') continue;
    const [a, b] = [keyOf(f.a), keyOf(f.b)];
    // A flow counts once per entity, also when both ends are the same one.
    for (const [key, peer, end] of a === b ? [[a, undefined, f.a] as const] : [[a, b, f.a] as const, [b, a, f.b] as const]) {
      if (!key) continue;
      let t = all.get(key);
      if (!t) all.set(key, (t = new Tally()));
      if (f.metric === 'DATA_TRANSFERRED') {
        t.bytes += f.value;
        if (peer) add(t.partners, peer, f.value);
        if (f.value > 0) t.trafficBuckets.add(f.bucket);
      } else {
        if (f.metric === 'RETRANSMISSIONS') t.retrans += f.value;
        else t.timeouts += f.value;
        if (f.value > 0) {
          t.eventBuckets.add(f.bucket);
          if (peer) add(t.peers, peer, f.value);
        }
      }
      // Where the events are says where the problem is; the traffic only decides without any.
      const weight = f.metric === 'DATA_TRANSFERRED' ? Math.min(f.value / 1e12, 0.5) : f.value;
      const cluster = end.cluster ?? clusterOf(f.monitor);
      if (cluster) add(t.clusters, cluster, weight);
      if (end.vpcId) add(t.vpcs, end.vpcId, weight);
    }
  }
  return all;
}

function kindsAndRates(item: AttentionItem): Pick<Observation, 'kinds' | 'rates'> {
  const kinds = new Set<IncidentKind>();
  const rates: Observation['rates'] = {};
  for (const s of item.signals) {
    // A composite condition is a high retransmission rate while the traffic falls.
    const kind = s.kind === 'composite' ? 'retrans' : s.kind;
    if (kind === 'alarm' || kind === 'nhi') continue;
    if (s.severity === 'critical' || kind === 'missing') kinds.add(kind);
    if ((kind === 'retrans' || kind === 'timeout') && s.value !== null && s.baseline !== null) {
      rates[kind] ??= { value: s.value, bar: s.baseline };
    }
  }
  return { kinds: [...kinds], rates };
}

const endOf = (e: EndpointInfo): FigureEnd => {
  const { name } = entityRef(e);
  return { name, pod: e.serviceName && e.podName ? e.podName : null, az: e.az || null, node: e.instanceId || null, vpc: e.vpcId || null };
};

/** One row per connection: both ends, port and category. An edgeHash does not depend on the direction. */
function connectionsOf(flows: FlowEdge[], keyOf: KeyOf, clusterOf: ClusterOf) {
  const rows = new Map<string, { row: FigureConnection; keys: (string | undefined)[] }>();
  for (const f of flows) {
    if (f.metric === 'ROUND_TRIP_TIME') continue;
    const id = `${edgeKey(f)}|${f.category}`;
    let c = rows.get(id);
    if (!c) {
      c = { keys: [keyOf(f.a), keyOf(f.b)], row: { a: endOf(f.a), b: endOf(f.b), port: f.targetPort ?? null, category: f.category,
        cluster: clusterOf(f.monitor), retrans: 0, timeouts: 0, bytes: 0 } };
      rows.set(id, c);
    }
    c.row[f.metric === 'RETRANSMISSIONS' ? 'retrans' : f.metric === 'TIMEOUTS' ? 'timeouts' : 'bytes'] += f.value;
  }
  return [...rows.values()];
}

const eventsOf = (c: FigureConnection) => c.retrans + c.timeouts;
const nodesOf = (c: FigureConnection) => [...new Set([c.a.node, c.b.node])].filter((n) => n !== null);
const azsOf = (c: FigureConnection) => (c.a.az && c.b.az ? [[...new Set([c.a.az, c.b.az])].sort().join(', ')] : []);

/** The connections of others at the places of these connections, the places with the most events of these first. */
function othersAt(places: (c: FigureConnection) => string[], own: FigureConnection[], others: FigureConnection[]): FigureOthers[] {
  const weight = new Map<string, number>();
  for (const c of own) for (const p of places(c)) add(weight, p, eventsOf(c));
  return ranked(weight).slice(0, PLACES).flatMap((place) => {
    const there = others.filter((c) => places(c).includes(place));
    if (!there.length) return [];
    return [{ place, connections: there.length, withEvents: there.filter((c) => eventsOf(c) > 0).length,
      events: there.reduce((sum, c) => sum + eventsOf(c), 0), bytes: there.reduce((sum, c) => sum + c.bytes, 0) }];
  });
}

/**
 * Judges the last hour as `/api/attention` does, with the thresholds of the server: a personal
 * threshold of one browser must not decide what everybody is told.
 */
export function observe(pair: { current: FlowEdge[]; prior: FlowEdge[] }, at: string, clusterOf: ClusterOf): Seen {
  const { current } = pair;
  const compared = comparable(pair, HOUR_BUCKETS);
  const prior = compared ? pair.prior : [];
  const items = attentionItems(current, prior, { ...OPTS, skip: notComparable(pair, HOUR_BUCKETS) });
  // The same names as in the list: an address is its instance as soon as one flow says so.
  const refs = refsByLabel([...current, ...prior]);
  const keyOf: KeyOf = (e) => refs.get(entityKey(e, 'service'))?.key;
  const now = tallies(current, keyOf, clusterOf);
  const before = tallies(prior, keyOf, clusterOf);
  const onInstance = new Map<string, number>();
  for (const f of current) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    for (const id of new Set([f.a.instanceId, f.b.instanceId])) if (id) add(onInstance, `instance:${id}`, f.value);
  }

  const gone = new Set(items.filter((i) => i.signals.some((s) => s.kind === 'missing')).map((i) => i.key));
  const observations = items.map((item): Observation => {
    const { kinds, rates } = kindsAndRates(item);
    const { key, name, kind, namespace, severity } = item;
    const t = now.get(key) ?? new Tally();
    const past = before.get(key) ?? new Tally();
    const events = [...t.eventBuckets].sort();
    const missing = kinds.includes('missing');
    const lastTraffic = [...past.trafficBuckets].sort().at(-1);
    const times = missing ? [lastTraffic ?? at] : events.length ? events : [...t.trafficBuckets].sort();
    const places = missing ? past : t;
    return {
      key, name, kind: kind as Observation['kind'], namespace, severity, kinds, rates, buckets: events.length,
      first: times[0] ?? at, last: times.at(-1) ?? at,
      // A connection that vanished is one problem, although it takes both of its ends from the list.
      peer: (missing ? ranked(past.partners).find((k) => gone.has(k)) : ranked(t.peers)[0]) ?? null,
      clusters: ranked(places.clusters), vpcs: ranked(places.vpcs).slice(0, PLACES),
    };
  });

  return {
    observations, observed: current.length > 0, compared,
    bytes: (key) => Math.max(now.get(key)?.bytes ?? 0, onInstance.get(key) ?? 0),
    figures: (keys) => {
      const wanted = new Set(keys);
      const all = connectionsOf(current, keyOf, clusterOf);
      const own = all.filter((c) => c.keys.some((k) => k !== undefined && wanted.has(k))).map((c) => c.row)
        .sort((x, y) => eventsOf(y) - eventsOf(x) || y.bytes - x.bytes).slice(0, CONNECTIONS);
      const others = all.filter((c) => !c.keys.some((k) => k !== undefined && wanted.has(k))).map((c) => c.row);
      return {
        at,
        targets: keys.map((key) => ({
          key, name: observations.find((o) => o.key === key)?.name ?? key.slice(key.indexOf(':') + 1),
          rates: observations.find((o) => o.key === key)?.rates ?? {},
          now: (now.get(key) ?? new Tally()).sums(), before: compared ? (before.get(key) ?? new Tally()).sums() : null,
        })),
        connections: own, nodes: othersAt(nodesOf, own, others), azs: othersAt(azsOf, own, others),
      };
    },
  };
}
