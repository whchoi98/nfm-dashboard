// Composite-condition view (G5). Datadog composite-alarm pattern applied as a
// dashboard SIGNAL on /alerts — NOT a CloudWatch alarm. Pure, no I/O. Flags
// service entities breaching >=2 of: high retransmission rate, and a large
// window-over-window volume drop.
import type { FlowEdge } from '../types';
import { ratePer } from './reliability';
import { judgedRate, RETRANS_RATE_DANGER, severityOver } from './aggregate';
import { moversLens } from './movers';

/** A rate over the danger threshold, or half of the traffic gone. The page words them. */
export type CompositeCondition = 'retrans' | 'volumeDrop';

export interface CompositeRow {
  label: string;
  conditions: CompositeCondition[];
  severity: 'critical' | 'warn';
  retransRate: number;
  volumeDeltaPct: number;
}

/**
 * The one new threshold this feature introduces (everything else reuses
 * RETRANS_RATE_DANGER from aggregate.ts). A window-over-window
 * DATA_TRANSFERRED deltaPct (from moversLens; negative = decline) at or below
 * this cutoff counts as the "volume drop" condition — a -50% or worse change
 * in bytes transferred vs the prior window.
 */
export const VOLUME_DROP_PCT = -50;

/**
 * Flags service entities breaching >=2 of:
 *  1) retransRate > RETRANS_RATE_DANGER with at least MIN_EVENTS retransmissions (reliability lens, ratePer('service'))
 *  2) a >= 50% window-over-window drop in DATA_TRANSFERRED (movers lens)
 * Both lenses attribute bilaterally (each flow counts toward both endpoint
 * entities), so a single noisy edge can flag both sides — expected, mirrors
 * ratePer/moversLens themselves. Rows sorted by condition count desc, then
 * label asc.
 */
export function compositeConditions(current: FlowEdge[], prior: FlowEdge[]): CompositeRow[] {
  // Condition 1: high retransmission rate per service entity.
  const retrans = new Map<string, number>();
  for (const r of ratePer(current, 'service')) retrans.set(r.label, judgedRate(r.retransmissions, r.bytes));

  // Condition 2: large volume drop (deltaPct <= VOLUME_DROP_PCT) from the
  // DATA_TRANSFERRED movers list — NOT `.movers`, which does not exist on
  // MoversResult ({ dataTransferred, retransmissions, timeouts, silent }).
  // topN is unbounded here (moversLens defaults to top-8 by ABSOLUTE byte
  // change): a composite breach must also catch a low-traffic entity with a
  // severe RELATIVE drop (e.g. -90%) whose small absolute change would
  // otherwise fall outside the default top-8 and be silently missed. The
  // deltaPct <= VOLUME_DROP_PCT filter below plus the >=2-condition gate
  // control noise — not the mover ranking.
  const drop = new Map<string, number>();
  for (const m of moversLens(current, prior, { topN: Number.MAX_SAFE_INTEGER }).dataTransferred) {
    if (m.deltaPct != null && m.deltaPct <= VOLUME_DROP_PCT) drop.set(m.label, m.deltaPct);
  }

  const labels = new Set<string>([...retrans.keys(), ...drop.keys()]);
  const rows: CompositeRow[] = [];
  for (const label of labels) {
    const conditions: CompositeCondition[] = [];
    const rr = retrans.get(label) ?? 0;
    if (rr > RETRANS_RATE_DANGER) conditions.push('retrans');
    if (drop.has(label)) conditions.push('volumeDrop');
    if (conditions.length >= 2) {
      rows.push({ label, conditions, severity: severityOver(rr, RETRANS_RATE_DANGER),
        retransRate: rr, volumeDeltaPct: drop.get(label) ?? 0 });
    }
  }
  return rows.sort((x, y) => y.conditions.length - x.conditions.length || x.label.localeCompare(y.label));
}
