// How the map and its panel say names, numbers and states.
import { formatBytes, formatCount } from '@/lib/format';
import type { MapCard } from '@/lib/topology-map/build';
import type { Judgement, MapMetric, MapStatus } from '@/lib/topology-map/view';

export type T = (key: string, params?: Record<string, string | number>) => string;

/** The sign that goes with the color of a status. */
export const STATUS_MARK: Record<MapStatus, string | null> = { ok: null, warn: '!', danger: '!!' };

export const isOtherVpc = (card: Pick<MapCard, 'id'>) => card.id.startsWith('out:vpc:');

/** Workloads have names of their own; the fixed cards have a code (lib/topology-map/build.ts). */
export function cardName(t: T, card: Pick<MapCard, 'id' | 'box' | 'name'>): string {
  if (card.box.kind === 'namespace') return card.name;
  if (card.box.kind === 'nodes') return card.name || t('topology.map.azUnknown');
  // The end of the ID tells several other VPCs apart; the detail has all of it.
  if (isOtherVpc(card)) return t('topology.map.out.vpc', { id: card.name.slice(-4) });
  return t(`topology.map.out.${card.name}`);
}

export function boxName(t: T, box: MapCard['box']): string {
  if (box.kind !== 'namespace') return t(`topology.map.box.${box.kind}`);
  return box.name || t('topology.map.box.unknown');
}

const MEMBER = { namespace: 'pod', nodes: 'node', outside: 'ip' } as const;
export const memberKind = (card: Pick<MapCard, 'box'>) => MEMBER[card.box.kind];

/** The number of Pods, nodes or IPs with traffic; null when the flows named none. */
export const memberText = (t: T, card: MapCard) =>
  card.memberCount ? t(`topology.map.count.${memberKind(card)}`, { n: formatCount(card.memberCount) }) : null;

/** For a card or a line, where the room is short: no decimals from 100 on. The detail has them. */
export const metricText = (t: T, metric: MapMetric, value: number) =>
  metric === 'bytes' ? formatBytes(value).replace(/^(\d{3})\.\d/, '$1') : t('topology.map.events', { n: formatCount(value) });

/** The short value on a line: the rate, or the number of events where there is no rate. */
export function problemText(t: T, link: Judgement & { metrics: MapCard['metrics'] }): string {
  const value = link.perGb === null
    ? metricText(t, 'retransmissions', link.metrics.retransmissions + link.metrics.timeouts)
    : link.perGb.toFixed(1);
  return `${STATUS_MARK[link.status]} ${value}`;
}

export const metricName = (t: T, metric: MapMetric) => t(`topology.map.metric.${metric}`);

export const rateText = (t: T, perGb: number) => t('topology.map.perGb', { n: perGb.toFixed(1) });

/** What a link carries, its worse signal first: "재전송 13.0회/GB, 전송량 900 MB". */
export function linkSummary(t: T, { metrics, worst, perGb }: Judgement & { metrics: MapCard['metrics'] }): string {
  const traffic = `${metricName(t, 'bytes')} ${formatBytes(metrics.bytes)}`;
  if (!worst) return traffic;
  if (perGb !== null) return `${metricName(t, worst)} ${rateText(t, perGb)}, ${traffic}`;
  // Without traffic there is no rate, and "0 B" would read as if it had been measured.
  const events = (['retransmissions', 'timeouts'] as const).filter((m) => metrics[m] > 0)
    .map((m) => `${metricName(t, m)} ${metricText(t, m, metrics[m])}`);
  return [t('topology.map.trafficUnknown'), ...events].join(', ');
}
