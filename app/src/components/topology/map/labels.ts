// How the map and its panel say names, numbers and states.
import { formatBytes, formatCount, formatNumber, formatRate } from '@/lib/format';
import type { MapCard } from '@/lib/topology-map/build';
import type { T } from '@/lib/i18n/translate';
import type { Judgement, MapMetric, MapStatus } from '@/lib/topology-map/view';

export { boxName, cardName, fullName, isOtherVpc } from '@/lib/topology-map/card-text';
export type { T };

/** The cluster of the workloads in a box. What only a VPC monitor reports has none, and where the others name theirs it says so. */
export const clusterText = (t: T, { kind, cluster }: Pick<MapCard['box'], 'kind' | 'cluster'>, several: boolean) =>
  (several && kind === 'namespace' ? cluster ?? t('topology.map.box.clusterUnknown') : null);

/** The sign that goes with the color of a status. */
export const STATUS_MARK: Record<MapStatus, string | null> = { ok: null, warn: '!', danger: '!!' };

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
    : formatNumber(link.perGb);
  return `${STATUS_MARK[link.status]} ${value}`;
}

export const metricName = (t: T, metric: MapMetric) => t(`topology.map.metric.${metric}`);

/** What a link carries, its worse signal first: "재전송 13.0/GB, 전송량 900 MB". */
export function linkSummary(t: T, { metrics, worst, perGb }: Judgement & { metrics: MapCard['metrics'] }): string {
  const traffic = `${metricName(t, 'bytes')} ${formatBytes(metrics.bytes)}`;
  if (!worst) return traffic;
  if (perGb !== null) return `${metricName(t, worst)} ${formatRate(perGb)}, ${traffic}`;
  // Without traffic there is no rate, and "0 B" would read as if it had been measured.
  const events = (['retransmissions', 'timeouts'] as const).filter((m) => metrics[m] > 0)
    .map((m) => `${metricName(t, m)} ${metricText(t, m, metrics[m])}`);
  return [t('topology.map.trafficUnknown'), ...events].join(', ');
}
