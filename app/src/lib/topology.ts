// app/src/lib/topology.ts — pure builders for the Phase 3 topology/paths redesign.
// Transforms TopologySnapshot (/api/topology) and FlowEdge (/api/paths) payloads into
// view models for HopPath / AdjacencyMatrix / TopEdgesPanel. No I/O.
import type {
  DestCategory, EndpointInfo, FlowEdge, MetricName, TopoEdge, TopoNode, TopologySnapshot,
} from './types';
import { componentName } from './component-name';
import { workloadName } from './topology-map/names';

export type ResourceKind = 'pod' | 'namespace' | 'service' | 'cluster' | 'instance' | 'eni' | 'subnet' | 'az'
  | 'vpc' | 'vpce' | 'tgw' | 'nat' | 'lb' | 'awsservice' | 'region' | 'internet' | 'other';

/** `type`: what a component is, for the text above its name; `full`: its ARN. */
export interface Hop { kind: ResourceKind; label: string; id?: string; context?: string; type?: string; full?: string }

export type TierLevel = 'cluster' | 'namespace' | 'service' | 'pod';
export interface MatrixData { rows: string[]; cols: string[]; cells: { row: string; col: string; value: number }[]; }

// Ordered case-insensitive contains-rules. More specific substrings MUST come first:
// 'VpcEndpoint' must hit 'endpoint' (vpce) before 'vpc'; 'NetworkInterface' before generic checks.
const KIND_RULES: [needle: string, kind: ResourceKind][] = [
  ['transitgateway', 'tgw'], ['tgw', 'tgw'],
  ['natgateway', 'nat'], ['loadbalancer', 'lb'],
  ['networkinterface', 'eni'], ['eni', 'eni'],
  ['vpcendpoint', 'vpce'], ['endpoint', 'vpce'], ['vpce', 'vpce'],
  ['subnet', 'subnet'],
  ['instance', 'instance'],
  ['s3', 'awsservice'], ['dynamodb', 'awsservice'], ['cloudwatch', 'awsservice'], ['logs', 'awsservice'],
  ['internet', 'internet'], ['igw', 'internet'],
  ['region', 'region'],
  ['vpc', 'vpc'], // after vpce/endpoint so 'VpcEndpoint' never lands here
];

/** Map a traversedConstructs componentType to a ResourceKind (case-insensitive contains). */
export function resourceKindOf(componentType?: string): ResourceKind {
  if (!componentType) return 'other';
  const t = componentType.toLowerCase();
  for (const [needle, kind] of KIND_RULES) if (t.includes(needle)) return kind;
  return 'other';
}

/** Classify a flow endpoint: pod > instance > subnet > plain ip. */
export function endpointKind(e: EndpointInfo): ResourceKind {
  if (e.podName) return 'pod';
  if (e.instanceId) return 'instance';
  if (e.subnetId) return 'subnet';
  return 'other';
}

function endpointHop(e: EndpointInfo): Hop {
  const kind = endpointKind(e);
  const label = kind === 'pod'
    ? (e.podNamespace ? `${e.podNamespace}/${e.podName}` : e.podName ?? '')
    : kind === 'instance' ? e.instanceId ?? ''
    : e.ip ?? e.subnetId ?? '';
  const context = [e.az, e.region, e.vpcId].filter(Boolean).join(', ') || undefined;
  return { kind, label, id: e.instanceId ?? e.podName, context };
}

/** Chain a FlowEdge into hops: src endpoint → traversed constructs → dst endpoint. */
export function buildHops(edge: FlowEdge): Hop[] {
  const traversed: Hop[] = (edge.traversedConstructs ?? []).map((tc) => ({
    kind: resourceKindOf(tc.componentType),
    label: componentName(tc),
    id: tc.componentId,
    type: tc.componentType ?? '',
    full: tc.componentArn,
  }));
  return [endpointHop(edge.a), ...traversed, endpointHop(edge.b)];
}

// The entity of a node at a level, by the name that the matrix shows. Only pods roll up;
// everything else stays itself, and so does a pod without the name that the level needs.
function levelIdOf(n: TopoNode, level: TierLevel): string {
  const name = n.label || n.id;
  if (n.kind !== 'pod') return name;
  if (level === 'cluster') return n.cluster || '—';
  if (level === 'namespace') return n.namespace || name;
  const own = level === 'service' ? workloadName(name) : name;
  return n.namespace ? `${n.namespace}/${own}` : own;
}

/** Node ID to entity; an ID without a node stays itself. */
function levelIds(topo: TopologySnapshot, level: TierLevel): (nodeId: string) => string {
  const ids = new Map(topo.nodes.map((n) => [n.id, levelIdOf(n, level)]));
  return (nodeId) => ids.get(nodeId) ?? nodeId;
}

/** rows = source entities, cols = target entities; cells = summed metric per (row, col). */
export function buildMatrix(topo: TopologySnapshot, metric: MetricName, level: TierLevel): MatrixData {
  const idOf = levelIds(topo, level);
  const rows: string[] = [];
  const cols: string[] = [];
  const sums = new Map<string, { row: string; col: string; value: number }>();
  for (const e of topo.edges) {
    const row = idOf(e.source);
    const col = idOf(e.target);
    if (!rows.includes(row)) rows.push(row);
    if (!cols.includes(col)) cols.push(col);
    const key = `${row}→${col}`;
    const cell = sums.get(key) ?? { row, col, value: 0 };
    cell.value += e.metrics[metric] ?? 0;
    sums.set(key, cell);
  }
  return { rows, cols, cells: [...sums.values()] };
}

/**
 * Pre-filter a snapshot before the matrix and top-edges builders run.
 * `cluster` keeps nodes of that cluster — leniently: nodes WITHOUT a cluster
 * (only pods carry one per collector/src/storage.ts; node/vpc/external don't)
 * also survive, so that traffic to them stays in the matrix — plus edges whose
 * BOTH endpoints survive. `category` keeps only edges of that category. When
 * any filter is active, nodes left with no surviving edge are pruned. Empty
 * string = no filtering on that axis; returns the input unchanged when nothing
 * is filtered so referential equality is preserved for memoization.
 */
export function filterTopology(
  topo: TopologySnapshot,
  cluster: string,
  category: DestCategory | '',
): TopologySnapshot {
  if (!cluster && !category) return topo;
  let nodes = topo.nodes;
  let edges = topo.edges;
  if (cluster) {
    nodes = nodes.filter((n) => !n.cluster || n.cluster === cluster);
    const ids = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  }
  if (category) edges = edges.filter((e) => e.category === category);
  // A filter is active here: drop nodes no surviving edge references, so the
  // lenient rule can't leave disconnected infra floating in the views.
  const referenced = new Set(edges.flatMap((e) => [e.source, e.target]));
  nodes = nodes.filter((n) => referenced.has(n.id));
  return { ...topo, nodes, edges };
}

/** Top-n edges sorted desc by the metric (missing metric counts as 0; ties keep input order). */
export function rankEdges(topo: TopologySnapshot, metric: MetricName, n: number): TopoEdge[] {
  return [...topo.edges]
    .sort((a, b) => (b.metrics[metric] ?? 0) - (a.metrics[metric] ?? 0))
    .slice(0, n);
}

/**
 * Resolve an aggregated pair (matrix row/col entity ids at the given level) back to the heaviest underlying TopoEdge by the
 * metric — the topology page uses it to open the hop-path panel with a real
 * `/api/paths?edge=` hash. Returns null when no underlying edge matches.
 */
export function resolveEdge(
  topo: TopologySnapshot,
  level: TierLevel,
  sourceId: string,
  targetId: string,
  metric: MetricName,
): TopoEdge | null {
  const idOf = levelIds(topo, level);
  let best: TopoEdge | null = null;
  for (const e of topo.edges) {
    if (idOf(e.source) !== sourceId || idOf(e.target) !== targetId) continue;
    if (!best || (e.metrics[metric] ?? 0) > (best.metrics[metric] ?? 0)) best = e;
  }
  return best;
}
