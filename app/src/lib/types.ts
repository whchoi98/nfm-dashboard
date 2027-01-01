// App-local copy of the collector data shapes (collector/src/types.ts, wi-query.ts, onboard.ts).
// Kept as a small local module instead of a cross-workspace import so the Next.js build stays
// self-contained. Field names MUST stay identical to the collector output.
export type MetricName = 'DATA_TRANSFERRED' | 'RETRANSMISSIONS' | 'TIMEOUTS' | 'ROUND_TRIP_TIME';
// All 11 destination categories accepted by the live NFM API (verified 2026-07 via
// StartQueryWorkloadInsightsTopContributors). INTERNET/AWS_SERVICE/TRANSIT_GATEWAY/LOCAL_ZONE
// are only produced by the Workload Insights collector, never by the flows collector.
export type DestCategory = 'INTRA_AZ' | 'INTER_AZ' | 'INTER_VPC'
  | 'UNCLASSIFIED' | 'AMAZON_S3' | 'AMAZON_DYNAMODB' | 'INTER_REGION'
  | 'INTERNET' | 'AWS_SERVICE' | 'TRANSIT_GATEWAY' | 'LOCAL_ZONE';

export interface EndpointInfo { ip?: string; instanceId?: string; subnetId?: string; az?: string;
  vpcId?: string; region?: string; podName?: string; podNamespace?: string; serviceName?: string;
  /** The EKS cluster of a named end, set by countOnce where several are shown together. Not collected. */
  cluster?: string; }
export interface TraversedComponent { componentId?: string; componentType?: string;
  componentArn?: string; serviceName?: string; }
export interface FlowEdge { edgeHash: string; monitor: string; metric: MetricName;
  category: DestCategory; bucket: string; value: number; unit: string;
  a: EndpointInfo; b: EndpointInfo; snatIp?: string; dnatIp?: string; targetPort?: number;
  /** Missing when the window was read without paths (`WindowOptions` in ddb.ts). */
  traversedConstructs?: TraversedComponent[]; }

export interface TopoNode { id: string; kind: 'pod' | 'node' | 'vpc' | 'external'; label: string;
  namespace?: string; cluster?: string; az?: string; vpcId?: string; }
export interface TopoEdge { id: string; source: string; target: string;
  metrics: Partial<Record<MetricName, number>>; category: DestCategory; targetPort?: number; }
export interface TopologySnapshot { generatedAt: string; nodes: TopoNode[]; edges: TopoEdge[]; }

// Workload Insights rows written by the collector under WI#latest/all (collector/src/wi-query.ts)
export interface WiRow { accountId?: string; localSubnetId?: string; localAz?: string;
  localVpcId?: string; remoteIdentifier?: string; value?: number; }
export interface WiResult { metric: string; category: string; rows: WiRow[]; }

// Agent coverage written under COVERAGE#latest/all (collector/src/onboard.ts)
export interface Coverage {
  standalone: { instanceId: string; tagged: boolean; roleName?: string; policyAttached: boolean }[];
  eksNodeCount: number;
  /** The same per cluster, by the tag of the instances. Missing in what an older collector wrote. */
  eksClusters?: Record<string, number>;
}

export interface CycleStats { started: number; succeeded: number; failed: number;
  throttled: number; rows: number; }
export interface CollectionStatus { cycleTs: string; stats: CycleStats; }

// DNS aggregate written by the collector under DNS#latest/all and DNS#latest/<cluster> (collector/src/dns.ts)
// latencySampleCount = number of duration samples that fed latencyP50/P95: Route53 Resolver query
// logs carry no per-query latency, so bySource.resolver.latencySampleCount is always 0 in production —
// this field lets the UI distinguish "no latency data" from a genuine 0ms measurement.
export interface DnsSourceStat { latencyP50: number; latencyP95: number; latencySampleCount: number; failRate: number; count: number }
/** One cluster, or null for the instances outside of them. `p95` is null without response times, `failRate` without a query. */
export interface DnsClusterStat { cluster: string | null; source: 'coredns' | 'resolver'; count: number; failRate: number | null; p95: number | null }
export interface DnsAggregate { enabled: boolean;
  topDomains: { name: string; count: number; internal: boolean }[];
  failures: { key: string; label: string; nxdomain: number; servfail: number; total: number; failRate: number }[];
  latency: { p50: number; p90: number; p95: number; max: number; count: number };
  queryTypes: { type: string; count: number }[];
  resolution: { nodes: { name: string }[]; links: { source: number; target: number; value: number }[] };
  nameFlow: { ip: string; name: string }[];
  /** The clusters whose DNS queries are logged. Missing in what an older collector wrote. */
  clusters?: string[];
  /** Their figures side by side, only in the aggregate of all clusters. */
  byCluster?: DnsClusterStat[];
  /** How long the counted time is. */
  minutes?: number;
  /** There were more different queries than the log service lists: the rarest are missing. */
  cut?: boolean;
  /** The collection cycle that stored this aggregate; null when there is none. */
  cycleTs?: string | null;
  // Optional: older DNS#latest items (written before this field existed) won't have it —
  // UI must handle the awaiting-data / undefined case.
  bySource?: { coredns: DnsSourceStat; resolver: DnsSourceStat }; }
