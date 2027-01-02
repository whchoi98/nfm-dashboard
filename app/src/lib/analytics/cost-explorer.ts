// Cost-explorer lens (Phase 8 Task 4). Pure functions, no I/O.
// Consumed by /api/cost-explorer — the route exposes this shape as JSON verbatim.
// Pricing is NOT redefined here: every USD figure goes through cost.ts bytesToUsd.
import type { DestCategory, FlowEdge } from '../types';
import { CATEGORY_ORDER } from '../chart-tokens';
import type { Series } from './aggregate';
import { bytesToUsd, monthFactorOf, monthlyCostTrend, topCostContributors, type CostWindow } from './cost';

const SAVINGS_LIMIT = 8;

export interface CostGroupRow { label: string; bytes: number; usd: number; }
export interface SavingsRow { label: string; usd: number; hint: string; }
export interface CostExplorerResult {
  totalUsd: number;
  monthlyRunRate: number; // totalUsd scaled to 30 days
  monthFactor: number; // does the same for every other `usd` here, which is of the window
  byCluster: CostGroupRow[]; // desc by usd
  byNamespace: CostGroupRow[]; // desc by usd
  byCategory: Record<DestCategory, { bytes: number; usd: number }>;
  byMonitor: CostGroupRow[]; // desc by usd
  savings: SavingsRow[]; // billed contributors only, desc by usd
  trend: Series; // the cost of a month at the rate of each point (monthlyCostTrend)
}

// t()-able recommendation key per billed category (translated in ko.json/en.json).
const SAVINGS_HINT: Partial<Record<DestCategory, string>> = {
  INTER_AZ: 'costHint.colocate',
  INTER_VPC: 'costHint.vpcEndpoint',
  INTER_REGION: 'costHint.region',
};

/** i18n key of the savings advice for a billed category. */
export function savingsHint(category: DestCategory): string {
  return SAVINGS_HINT[category] ?? 'costHint.colocate';
}

/** Default monitor→cluster deriver (collector naming convention):
 *  `nfm-eks-<cluster>` → `<cluster>`, `nfm-vpc-*` → 'vpc', otherwise the monitor name. */
export function deriveCluster(monitor: string): string {
  if (monitor.startsWith('nfm-eks-') && monitor.length > 'nfm-eks-'.length) {
    return monitor.slice('nfm-eks-'.length);
  }
  if (monitor.startsWith('nfm-vpc')) return 'vpc';
  return monitor;
}

/** Namespaces a flow belongs to: each endpoint's podNamespace (deduped);
 *  'unknown' only when NEITHER endpoint carries one (applyFlowFilters semantics). */
function namespacesOf(f: FlowEdge): string[] {
  const set = new Set<string>();
  if (f.a.podNamespace) set.add(f.a.podNamespace);
  if (f.b.podNamespace) set.add(f.b.podNamespace);
  return set.size > 0 ? [...set] : ['unknown'];
}

/** Accumulate bytes+usd under `label`, then finish() → rows desc by usd. */
function makeAccumulator() {
  const rows = new Map<string, CostGroupRow>();
  return {
    add(label: string, bytes: number, usd: number) {
      const row = rows.get(label) ?? { label, bytes: 0, usd: 0 };
      row.bytes += bytes;
      row.usd += usd;
      rows.set(label, row);
    },
    finish(): CostGroupRow[] {
      return [...rows.values()].sort(
        (x, y) => y.usd - x.usd || y.bytes - x.bytes || x.label.localeCompare(y.label),
      );
    },
  };
}

/**
 * Deep cost-explorer lens over a flows window: billed USD (cost.ts pricing)
 * grouped by cluster / namespace / category / monitor, a 30-day run-rate,
 * savings recommendations for the top billed contributors and the trend of the
 * monthly cost. Only DATA_TRANSFERRED flows carry bytes, so everything
 * derives from those; a flow spanning two namespaces counts toward both.
 * `flows` has each flow once. `reports` has it once per monitor and feeds only
 * byMonitor, whose rows can add up to more than the total: monitors overlap.
 */
export function costExplorerLens(
  flows: FlowEdge[],
  opts?: CostWindow & { clusterOf?: (monitor: string) => string; reports?: FlowEdge[] },
): CostExplorerResult {
  const monthFactor = monthFactorOf(opts?.windowSeconds);
  const clusterOf = opts?.clusterOf ?? deriveCluster;

  const byCategory = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, { bytes: 0, usd: 0 }]),
  ) as Record<DestCategory, { bytes: number; usd: number }>;

  const clusters = makeAccumulator();
  const namespaces = makeAccumulator();
  const monitors = makeAccumulator();
  let totalUsd = 0;
  const billedFlows: FlowEdge[] = [];

  for (const f of flows) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    const usd = bytesToUsd(f.value, f.category);
    totalUsd += usd;
    if (usd > 0) billedFlows.push(f);

    clusters.add(clusterOf(f.monitor), f.value, usd);
    for (const ns of namespacesOf(f)) namespaces.add(ns, f.value, usd);

    const slot = byCategory[f.category] ?? (byCategory[f.category] = { bytes: 0, usd: 0 });
    slot.bytes += f.value;
    slot.usd += usd;
  }

  for (const f of opts?.reports ?? flows) {
    if (f.metric === 'DATA_TRANSFERRED') monitors.add(f.monitor, f.value, bytesToUsd(f.value, f.category));
  }

  // Savings = top billed pairs (cost.ts CostRow) with a t()-able hint per
  // dominant category; rows are already desc by usd from topCostContributors.
  const savings: SavingsRow[] = topCostContributors(billedFlows, 'service', SAVINGS_LIMIT)
    .filter((r) => r.usd > 0)
    .map((r) => ({ label: r.label, usd: r.usd, hint: savingsHint(r.category) }));

  return {
    totalUsd,
    monthlyRunRate: totalUsd * monthFactor,
    monthFactor,
    byCluster: clusters.finish(),
    byNamespace: namespaces.finish(),
    byCategory,
    byMonitor: monitors.finish(),
    savings,
    trend: monthlyCostTrend(flows, opts),
  };
}
