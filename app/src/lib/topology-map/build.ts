// The cards and links of the namespace map, made on the server from one window of flows.
// The window already holds each flow once (lib/count-once.ts), so everything here just adds up.
import type { DestCategory, EndpointInfo, FlowEdge, MetricName } from '../types';
import { workloadName } from './names';

export interface MapMetrics { bytes: number; retransmissions: number; timeouts: number }

export interface MapMember {
  name: string;
  metrics: MapMetrics;
  /** The instance that has this address, where the card lists addresses. */
  instance?: string;
}

export interface MapCard {
  id: string;
  box: { kind: 'outside' | 'namespace' | 'nodes'; name: string | null; cluster: string | null };
  /** For the fixed cards a code (category, 'ip', 'unclassified') that the page translates. */
  name: string;
  /** By transferred bytes, at most MAX_MEMBERS. */
  members: MapMember[];
  memberCount: number;
  /** Traffic with other cards. */
  metrics: MapMetrics;
  /** Traffic within the card. */
  inside: MapMetrics;
}

export interface MapLink {
  id: string; a: string; b: string; metrics: MapMetrics;
  categories: DestCategory[]; ports: number[];
  /** edgeHash with the most bytes, for the link to the path page. */
  topEdge: string;
}

export interface TopologyMap { windowSeconds: number; cards: MapCard[]; links: MapLink[] }

const MAX_MEMBERS = 50;
const MAX_PORTS = 5;

// The map has no round trip time: flows carry no value for it.
const FIELD: Partial<Record<MetricName, keyof MapMetrics>> = {
  DATA_TRANSFERRED: 'bytes', RETRANSMISSIONS: 'retransmissions', TIMEOUTS: 'timeouts',
};

const zero = (): MapMetrics => ({ bytes: 0, retransmissions: 0, timeouts: 0 });
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A workload that pods were seen in. */
interface Workload { namespace: string; workload: string; pod: string; cluster: string | null }

interface Place {
  id: string;
  box: MapCard['box'];
  name: string;
  member: string | null;
  instance?: string;
}

/** What one end of a flow is, learned from the whole window before anything is added up. */
function identify(flows: FlowEdge[], clusterOf: (monitor: string) => string | null) {
  // A stored empty name means missing, so every test here is `||`.
  const podKey = (e: EndpointInfo) => `${e.vpcId || ''}|${e.podNamespace || ''}|${e.podName}`;
  const ipKey = (e: EndpointInfo) => (e.ip && e.vpcId ? `${e.vpcId}|${e.ip}` : null);
  const workloadKey = (vpcId: string | undefined, namespace: string, workload: string) =>
    `${vpcId || ''}|${namespace}|${workload}`;

  const clusterVpcs = new Set<string>();
  const services = new Map<string, string>();
  for (const f of flows) {
    for (const e of [f.a, f.b]) {
      if (e.vpcId && (e.podName || e.serviceName)) clusterVpcs.add(e.vpcId);
      if (!e.podName || !e.serviceName) continue;
      const known = services.get(podKey(e));
      // A pod of several services gets one of them, whatever the order of the flows.
      if (!known || e.serviceName < known) services.set(podKey(e), e.serviceName);
    }
  }

  const workloadOf = (e: EndpointInfo): string | null =>
    e.serviceName || (e.podName ? services.get(podKey(e)) || workloadName(e.podName) : null);

  // With several clusters a name says its own (count-once.ts), and the monitor of one also sees the far end
  // of a flow to another. With one cluster, or one chosen, no name has any and the monitor says it.
  const several = flows.some((f) => f.a.cluster || f.b.cluster);
  const clusterAt = (f: FlowEdge, own: string | null | undefined) => (several ? own ?? null : clusterOf(f.monitor));

  const clusters = new Map<string, Set<string>>();
  const pods = new Map<string, Workload>();
  const order = (w: Workload) => `${w.namespace}/${w.workload}/${w.pod}`;
  for (const f of flows) {
    for (const e of [f.a, f.b]) {
      const cluster = clusterAt(f, e.cluster);
      const workload = workloadOf(e);
      if (!workload) continue;
      const namespace = e.podNamespace || '';
      if (cluster) {
        const key = workloadKey(e.vpcId, namespace, workload);
        clusters.set(key, (clusters.get(key) ?? new Set()).add(cluster));
      }
      const address = ipKey(e);
      if (!e.podName || !address) continue;
      const pod = { namespace, workload, pod: e.podName, cluster };
      const known = pods.get(address);
      const isSooner = !known || order(pod) < order(known);
      if (isSooner || (!known.cluster && order(pod) === order(known))) pods.set(address, pod);
    }
  }

  const workloadPlace = (f: FlowEdge, e: EndpointInfo, own: string | null | undefined, namespace: string, workload: string,
    member: string | null): Place => {
    // Another monitor (of all VPCs) reports no cluster: take the one of the workload's other flows.
    const known = clusters.get(workloadKey(e.vpcId, namespace, workload));
    const cluster = clusterAt(f, own) ?? (known?.size === 1 ? [...known][0] : null);
    return {
      id: `ns:${cluster ?? ''}/${namespace}/${workload}`,
      box: { kind: 'namespace', name: namespace || null, cluster },
      name: workload,
      member,
    };
  };

  const outside = (key: string, name: string, e: EndpointInfo): Place => ({
    id: `out:${key}`,
    box: { kind: 'outside', name: null, cluster: null },
    name,
    member: e.ip || e.instanceId || null,
    ...(e.ip && e.instanceId ? { instance: e.instanceId } : {}),
  });

  /** An end that nothing but its category places: it has no VPC and no instance. */
  const nowhere = (e: EndpointInfo) => !e.vpcId && !e.instanceId && !e.podName && !e.serviceName;

  return (f: FlowEdge, e: EndpointInfo, other: EndpointInfo): Place => {
    const named = workloadOf(e);
    const address = ipKey(e);
    const pod = address ? pods.get(address) : undefined;
    // 1: a Kubernetes name.
    if (named) {
      const member = e.podName || (pod?.workload === named ? pod.pod : e.ip || e.instanceId || null);
      return workloadPlace(f, e, e.cluster, e.podNamespace || '', named, member);
    }
    // 2: the address of a named pod. Not with an instance ID: pods on the host network
    // share the node's address, and one of them would get all the traffic of the node.
    if (!e.instanceId && pod) return workloadPlace(f, e, pod.cluster, pod.namespace, pod.workload, pod.pod);
    // 3: an instance in a VPC where pods were seen.
    if (e.instanceId && e.vpcId && clusterVpcs.has(e.vpcId)) {
      return {
        id: `node:${e.az || ''}`,
        box: { kind: 'nodes', name: null, cluster: null },
        name: e.az || '',
        member: e.instanceId,
      };
    }
    // 4: the service that the category names, unless the other end is the better candidate
    // for it: the category belongs to the flow, and the client must not become the service.
    if ((f.category === 'AMAZON_S3' || f.category === 'AMAZON_DYNAMODB')
      && (nowhere(e) || !nowhere(other))) return outside(f.category, f.category, e);
    // 5: a VPC.
    if (e.vpcId) {
      return clusterVpcs.has(e.vpcId) ? outside('ip', 'ip', e) : outside(`vpc:${e.vpcId}`, e.vpcId, e);
    }
    // 6: the rest.
    return f.category === 'INTER_REGION'
      ? outside('INTER_REGION', 'INTER_REGION', e)
      : outside('unclassified', 'unclassified', e);
  };
}

/** Keys by their bytes, the largest first; equal bytes in the given order. */
function ranked<K>(sums: Map<K, number>, tie: (a: K, b: K) => number): K[] {
  return [...sums].sort((x, y) => y[1] - x[1] || tie(x[0], y[0])).map(([key]) => key);
}

const addTo = <K>(sums: Map<K, number>, key: K, value: number) => sums.set(key, (sums.get(key) ?? 0) + value);

interface CardSum extends Omit<MapCard, 'members' | 'memberCount'> { members: Map<string, Omit<MapMember, 'name'>> }
interface LinkSum {
  a: string; b: string; metrics: MapMetrics;
  categories: Map<DestCategory, number>; ports: Map<number, number>; edges: Map<string, number>;
}

export function buildTopologyMap(
  flows: FlowEdge[],
  opts: { windowSeconds: number; clusterOf: (monitor: string) => string | null; namespace?: string | null },
): TopologyMap {
  const counted = flows.filter((f) => FIELD[f.metric]);
  const place = identify(counted, opts.clusterOf);
  const namespace = opts.namespace && opts.namespace !== 'all' ? opts.namespace : null;
  const inNamespace = (p: Place) => p.box.kind === 'namespace' && p.box.name === namespace;

  const cards = new Map<string, CardSum>();
  const links = new Map<string, LinkSum>();
  const cardOf = ({ id, box, name }: Place): CardSum => {
    let card = cards.get(id);
    if (!card) {
      card = { id, box, name, metrics: zero(), inside: zero(), members: new Map() };
      cards.set(id, card);
    }
    return card;
  };
  const addMember = (card: CardSum, { member, instance }: Place, field: keyof MapMetrics, value: number) => {
    if (!member) return;
    let sum = card.members.get(member);
    if (!sum) card.members.set(member, (sum = { metrics: zero() }));
    sum.metrics[field] += value;
    // The first one wins, as in entitiesOf: an address can move to another instance.
    if (instance && !sum.instance) sum.instance = instance;
  };

  for (const f of counted) {
    const field = FIELD[f.metric]!;
    const from = place(f, f.a, f.b);
    const to = place(f, f.b, f.a);
    // Filtered here and not before, so that names are learned from the whole window.
    if (namespace && !inNamespace(from) && !inNamespace(to)) continue;
    const a = cardOf(from);
    const b = cardOf(to);
    addMember(a, from, field, f.value);
    if (a !== b || to.member !== from.member) addMember(b, to, field, f.value);
    if (a === b) {
      a.inside[field] += f.value;
      continue;
    }
    a.metrics[field] += f.value;
    b.metrics[field] += f.value;

    const [low, high] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    const id = `${low}|${high}`;
    let link = links.get(id);
    if (!link) {
      link = { a: low, b: high, metrics: zero(), categories: new Map(), ports: new Map(), edges: new Map() };
      links.set(id, link);
    }
    link.metrics[field] += f.value;
    const bytes = field === 'bytes' ? f.value : 0;
    addTo(link.categories, f.category, bytes);
    addTo(link.edges, f.edgeHash, bytes);
    if (f.targetPort !== undefined) addTo(link.ports, f.targetPort, bytes);
  }

  return {
    windowSeconds: opts.windowSeconds,
    cards: [...cards.values()]
      .map(({ members, ...card }) => ({
        ...card,
        members: [...members]
          .map(([name, member]) => ({ name, ...member }))
          .sort((x, y) => y.metrics.bytes - x.metrics.bytes || byText(x.name, y.name))
          .slice(0, MAX_MEMBERS),
        memberCount: members.size,
      }))
      .sort((x, y) => byText(x.id, y.id)),
    links: [...links]
      .map(([id, { a, b, metrics, categories, ports, edges }]) => ({
        id, a, b, metrics,
        categories: ranked(categories, byText),
        ports: ranked(ports, (x, y) => x - y).slice(0, MAX_PORTS),
        topEdge: ranked(edges, byText)[0],
      }))
      .sort((x, y) => byText(x.id, y.id)),
  };
}
