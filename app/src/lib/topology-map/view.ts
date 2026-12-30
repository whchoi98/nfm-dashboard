// What the map draws: status per link and card, the links a view button leaves, and line widths.
// Pure and run in the browser, so that a changed threshold needs no new read.
import { RETRANS_RATE_DANGER, RETRANS_RATE_WARN } from '../analytics/aggregate';
import type { MapCard, MapLink, MapMetrics, TopologyMap } from './build';

export type MapStatus = 'ok' | 'warn' | 'danger';
export type MapMetric = 'bytes' | 'retransmissions' | 'timeouts';
export type MapFilter = 'problems' | 'main' | 'all';
/** Events per GB, the same for retransmissions and timeouts, and the traffic a judgement needs. */
export interface MapThresholds { warn: number; danger: number; minBytes: number }

export interface Judgement {
  status: MapStatus;
  /** The signal with more events; null without events. */
  worst: 'retransmissions' | 'timeouts' | null;
  /** Events per GB of the worse signal; null when no bytes were recorded. */
  perGb: number | null;
  /** True when too little traffic keeps events from being judged. */
  excluded: boolean;
}
export type JudgedLink = MapLink & Judgement;

export const DEFAULT_RATES = { warn: RETRANS_RATE_WARN, danger: RETRANS_RATE_DANGER };

const MIN_BYTES_PER_HOUR = 10e6;
/** Without recorded bytes there is no rate: this many events are a warning. */
const MIN_EVENTS_WITHOUT_BYTES = 5;
const MAIN_LINKS = 20;
const RANK: Record<MapStatus, number> = { ok: 0, warn: 1, danger: 2 };

export function judge(m: MapMetrics, t: MapThresholds): Judgement {
  const events = m.retransmissions + m.timeouts;
  const worst = events === 0 ? null : m.timeouts > m.retransmissions ? 'timeouts' : 'retransmissions';
  if (m.bytes === 0) {
    const warn = events >= MIN_EVENTS_WITHOUT_BYTES;
    return { status: warn ? 'warn' : 'ok', worst, perGb: null, excluded: !warn && events > 0 };
  }
  const perGb = Math.max(m.retransmissions, m.timeouts) / (m.bytes / 1e9);
  const status: MapStatus = perGb >= t.danger ? 'danger' : perGb >= t.warn ? 'warn' : 'ok';
  // A rate over little traffic rises too easily to be called a problem.
  if (m.bytes < t.minBytes) return { status: 'ok', worst, perGb, excluded: status !== 'ok' };
  return { status, worst, perGb, excluded: false };
}

export const minBytesFor = (windowSeconds: number) =>
  MIN_BYTES_PER_HOUR * Math.max(1, windowSeconds / 3600);

const judged = (map: TopologyMap, t: MapThresholds): JudgedLink[] =>
  map.links.map((l) => ({ ...l, ...judge(l.metrics, t) }));

/** The links to check: critical first, then by rate; those without a rate last in their status. */
export function problemLinks(map: TopologyMap, thresholds: MapThresholds): { links: JudgedLink[]; excluded: number } {
  const all = judged(map, thresholds);
  return {
    links: all.filter((l) => l.status !== 'ok').sort((a, b) =>
      RANK[b.status] - RANK[a.status] || (b.perGb ?? -1) - (a.perGb ?? -1) || (a.id < b.id ? -1 : 1)),
    excluded: all.filter((l) => l.excluded).length,
  };
}

/** In the order of the map. A selection adds its own links to what the view button leaves. */
export function linksToDraw(map: TopologyMap, opts: {
  filter: MapFilter;
  metric: MapMetric;
  thresholds: MapThresholds;
  selected: { kind: 'card' | 'link'; id: string } | null;
}): JudgedLink[] {
  const { filter, metric, thresholds, selected } = opts;
  const all = judged(map, thresholds);
  if (filter === 'all') return all;
  // Without events a link is not among the largest, however few there are.
  const main = new Set(filter === 'main'
    ? all.filter((l) => l.metrics[metric] > 0).sort((a, b) => b.metrics[metric] - a.metrics[metric])
      .slice(0, MAIN_LINKS).map((l) => l.id)
    : []);
  const isSelected = (l: JudgedLink) => (selected?.kind === 'card'
    ? l.a === selected.id || l.b === selected.id
    : l.id === selected?.id);
  return all.filter((l) => l.status !== 'ok' || main.has(l.id) || isSelected(l));
}

/** 1 to 6 px by the square root of the chosen metric; a problem is never thinner than 2 px. */
export function linkWidth(value: number, max: number, status: MapStatus): number {
  const width = 1 + 5 * Math.sqrt(max > 0 ? Math.min(value / max, 1) : 0);
  return status === 'ok' ? width : Math.max(width, 2);
}

/**
 * The worst of the card's links and of its own total. The total includes the traffic inside
 * the card: the operations home judges totals, and the map must not call such a service fine.
 */
export function cardStatus(card: MapCard, links: JudgedLink[], thresholds: MapThresholds): MapStatus {
  const own = judge({
    bytes: card.metrics.bytes + card.inside.bytes,
    retransmissions: card.metrics.retransmissions + card.inside.retransmissions,
    timeouts: card.metrics.timeouts + card.inside.timeouts,
  }, thresholds).status;
  return links.reduce<MapStatus>((worst, l) => (
    (l.a === card.id || l.b === card.id) && RANK[l.status] > RANK[worst] ? l.status : worst), own);
}
