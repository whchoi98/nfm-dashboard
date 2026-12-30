// Deep links from the operations home. Query names match what the target page reads.
import type { AttentionItem } from '@/lib/analytics/attention';
import type { TimeRange } from '@/lib/analytics/filters';

function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = Object.entries(params)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return query ? `${path}?${query}` : path;
}

export const networkHref = (p: { namespace?: string; category?: string; range?: TimeRange }) =>
  withQuery('/network', { namespace: p.namespace, category: p.category, range: p.range });

export const topologyHref = (focus: string, range?: TimeRange) =>
  withQuery('/topology', { focus, range });

export const searchHref = (q: string) => withQuery('/search', { q });

/** The page that explains an alarm or a monitor; null for flow items, which open a panel. */
export function attentionHref(item: AttentionItem): string | null {
  if (item.kind === 'alarm') return '/alerts';
  if (item.kind === 'monitor') return `/monitors/${encodeURIComponent(item.name)}`;
  return null;
}
