// Deep links from the operations home. Query names match what the target page reads.
import type { AttentionItem } from '@/lib/analytics/attention';
import type { AnalyticsFilters, TimeRange } from '@/lib/analytics/filters';

/** A link with the given parameters; an undefined one is left out. */
export function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = Object.entries(params)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return query ? `${path}?${query}` : path;
}

export const networkHref = (p: { namespace?: string; category?: string; range?: TimeRange; cluster?: string }) =>
  withQuery('/network', { namespace: p.namespace, category: p.category, range: p.range, cluster: p.cluster });

/** /network with the current range and filters; `row` replaces the filter of the clicked row. */
export function networkWithFilters(
  { range, namespace, category }: AnalyticsFilters,
  row: { namespace?: string; category?: string } = {},
) {
  const active = (v: string) => (v === 'all' ? undefined : v);
  return networkHref({
    namespace: row.namespace ?? active(namespace),
    category: row.category ?? active(category),
    range,
  });
}

export const topologyHref = (focus: string, range?: TimeRange) =>
  withQuery('/topology', { focus, range });

/** The archive between two UTC days, for what is older than the seven days of the other pages. */
export const historyHref = (p: { from: string; to: string; namespace?: string; cluster?: string }) =>
  withQuery('/history', { from: p.from, to: p.to, namespace: p.namespace, cluster: p.cluster });

/** The hop path of one flow edge; it also works for flows that are no topology node. */
export const pathsHref = (edge: string) => withQuery('/paths', { edge });

export const searchHref = (q: string) => withQuery('/search', { q });

/** The page that explains an alarm or a monitor; null for flow items, which open a panel. */
export function attentionHref(item: AttentionItem): string | null {
  if (item.kind === 'alarm') return '/alerts';
  if (item.kind === 'monitor') return `/monitors/${encodeURIComponent(item.name)}`;
  return null;
}
