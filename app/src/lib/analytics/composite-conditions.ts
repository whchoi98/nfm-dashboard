// Composite-condition view (G5). Datadog composite-alarm pattern applied as a
// dashboard SIGNAL on /alerts — NOT a CloudWatch alarm. Pure, no I/O. Flags
// service entities breaching >=2 of: high retransmission rate, and a large
// window-over-window volume drop.
import type { FlowEdge } from '../types';
import { ratePer } from './reliability';
import { entitiesOf, judgedRate, RETRANS_RATE_DANGER, severityOver } from './aggregate';
import { moversLens, type Mover } from './movers';

/** A rate over the danger threshold, or half of the traffic gone. The page words them. */
export type CompositeCondition = 'retrans' | 'volumeDrop';

export interface CompositeRow {
  key: string;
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
 * Flags service entities breaching both of:
 *  1) retransRate > RETRANS_RATE_DANGER with at least MIN_EVENTS retransmissions (reliability lens, ratePer('service'))
 *  2) a >= 50% window-over-window drop in DATA_TRANSFERRED (movers lens)
 * Both lenses attribute bilaterally (each flow counts toward both endpoint
 * entities), so a single noisy edge can flag both sides — expected, mirrors
 * ratePer/moversLens themselves. `skip`: names that must not be compared (comparison.ts). Rows sorted by label.
 */
export function compositeConditions(
  current: FlowEdge[], prior: FlowEdge[], skip?: (label: string) => boolean, entities = entitiesOf(current, prior),
): CompositeRow[] {
  // Condition 1: high retransmission rate per service entity.
  const retrans = new Map<string, number>();
  for (const r of ratePer(current, 'service', entities)) retrans.set(r.key, judgedRate(r.retransmissions, r.bytes));

  // Condition 2: large volume drop (deltaPct <= VOLUME_DROP_PCT) from the
  // DATA_TRANSFERRED movers list — NOT `.movers`, which does not exist on
  // MoversResult ({ dataTransferred, retransmissions, timeouts, silent }).
  // topN is unbounded here (moversLens defaults to top-8 by ABSOLUTE byte
  // change): a composite breach must also catch a low-traffic entity with a
  // severe RELATIVE drop (e.g. -90%) whose small absolute change would
  // otherwise fall outside the default top-8 and be silently missed. The
  // deltaPct <= VOLUME_DROP_PCT filter below plus the retransmission rate
  // control noise — not the mover ranking.
  const drop = new Map<string, Mover>();
  for (const m of moversLens(current, prior, { topN: Number.MAX_SAFE_INTEGER, accept: (key) => !skip?.(key), entities }).dataTransferred) {
    if (m.deltaPct != null && m.deltaPct <= VOLUME_DROP_PCT) drop.set(m.key, m);
  }

  const rows: CompositeRow[] = [];
  for (const [key, { label, deltaPct, prior: before }] of drop) {
    const rr = retrans.get(key) ?? 0;
    if (rr <= RETRANS_RATE_DANGER) continue;
    rows.push({ key, label, conditions: ['retrans', 'volumeDrop'], severity: severityOver(rr, RETRANS_RATE_DANGER, before),
      retransRate: rr, volumeDeltaPct: deltaPct ?? 0 });
  }
  return rows.sort((x, y) => x.label.localeCompare(y.label));
}
