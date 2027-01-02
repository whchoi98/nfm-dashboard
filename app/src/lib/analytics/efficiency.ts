// Efficiency & cost-optimization lens (Phase 7 Task 1). Pure functions, no I/O.
// Consumed by /api/analytics/efficiency — the route exposes this shape as JSON verbatim.
// Pricing is NOT redefined here: every USD figure goes through cost.ts bytesToUsd.
import type { DestCategory, FlowEdge } from '../types';
import { CATEGORY_ORDER } from '../chart-tokens';
import type { Series } from './aggregate';
import { bytesToUsd, monthFactorOf, monthlyCostTrend, topCostContributors, type CostRow, type CostWindow } from './cost';

export interface EfficiencyResult {
  totalBytes: number;
  billedBytes: number;
  freeBytes: number;
  billedRatio: number; // 0..1 (0 when totalBytes is 0)
  byCategory: Record<DestCategory, { bytes: number; usd: number }>;
  windowUsd: number;
  monthlyUsdRunRate: number; // windowUsd scaled to 30 days
  monthFactor: number; // does the same for every other `usd` here, which is of the window
  topCrossAz: CostRow[]; // billed contributors only, desc by usd
  trend: Series; // the cost of a month at the rate of each point (monthlyCostTrend)
}

/** Billed-category test derived from the single pricing source of truth
 *  (cost.ts bytesToUsd): a category is billed iff it prices bytes above $0. */
function isBilled(category: DestCategory): boolean {
  return bytesToUsd(1e9, category) > 0;
}

/**
 * Cost-efficiency lens over a flows window: billed vs free byte split,
 * estimated USD for the window, a 30-day run-rate extrapolation, the top
 * billed (cross-AZ/VPC/Region) talkers and the trend of the monthly cost.
 * Only DATA_TRANSFERRED flows carry bytes, so everything derives from those.
 */
export function efficiencyLens(
  flows: FlowEdge[],
  opts?: CostWindow,
): EfficiencyResult {
  const monthFactor = monthFactorOf(opts?.windowSeconds);

  const byCategory = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, { bytes: 0, usd: 0 }]),
  ) as Record<DestCategory, { bytes: number; usd: number }>;

  let totalBytes = 0;
  let billedBytes = 0;
  let windowUsd = 0;

  for (const f of flows) {
    if (f.metric !== 'DATA_TRANSFERRED') continue;
    const usd = bytesToUsd(f.value, f.category);
    const slot = byCategory[f.category] ?? (byCategory[f.category] = { bytes: 0, usd: 0 });
    slot.bytes += f.value;
    slot.usd += usd;
    totalBytes += f.value;
    windowUsd += usd;
    if (isBilled(f.category)) billedBytes += f.value;
  }

  const billedFlows = flows.filter(
    (f) => f.metric === 'DATA_TRANSFERRED' && isBilled(f.category),
  );

  return {
    totalBytes,
    billedBytes,
    freeBytes: totalBytes - billedBytes,
    billedRatio: totalBytes > 0 ? billedBytes / totalBytes : 0,
    byCategory,
    windowUsd,
    monthlyUsdRunRate: windowUsd * monthFactor,
    monthFactor,
    topCrossAz: topCostContributors(billedFlows, 'service', 8),
    trend: monthlyCostTrend(flows, opts),
  };
}
