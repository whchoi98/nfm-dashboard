import { CATEGORY_ORDER, type DestCategory } from '../chart-tokens';
import type { HomeView } from './entity-ranking';
import { SHARED_KEYS, TIME_RANGES, type SharedFilters } from './filters';
import type { Scope, NetMetric } from './network-analytics';

export type FilterContext =
  | { page: '/'; view: HomeView }
  | { page: '/insights'; tab: string }
  | { page: '/network'; src: Scope; dst: Scope; netMetric: NetMetric }
  | { page: '/cost' | '/anomalies' };

export interface SavedFilter { name: string; filters: SharedFilters }
export const SAVED_FILTERS_KEY = 'nfm-saved-filters';
export const NAME_LIMIT = 40;

// An explicit "all" or default range must override a recipient's own settings and last choices.
export const sharedFilters = ({ range, cluster, namespace, category }: SharedFilters): SharedFilters =>
  ({ range, cluster, namespace, category });

/** Build from the actual controls. Never forward unrelated query fields, hashes or preset names. */
export function filterLink(origin: string, context: FilterContext, filters: SharedFilters): string {
  const url = new URL(context.page, origin);
  for (const key of SHARED_KEYS) url.searchParams.set(key, filters[key]);
  switch (context.page) {
    case '/': url.searchParams.set('view', context.view); break;
    case '/insights': url.searchParams.set('tab', context.tab); break;
    case '/network':
      url.searchParams.set('src', context.src);
      url.searchParams.set('dst', context.dst);
      url.searchParams.set('netMetric', context.netMetric);
      break;
  }
  return url.href;
}

export function parseSavedFilters(raw: string | null): SavedFilter[] {
  if (!raw) return [];
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const result: SavedFilter[] = [];
  const names = new Set<string>();
  for (const item of list) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const f = item?.filters;
    if (!name || name.length > NAME_LIMIT || names.has(name.toLowerCase()) || !f) continue;
    if (SHARED_KEYS.some((k) => typeof f[k] !== 'string' || !f[k].trim()) || !TIME_RANGES.includes(f.range)) continue;
    if (f.category !== 'all' && !CATEGORY_ORDER.includes(f.category as DestCategory)) continue;
    names.add(name.toLowerCase());
    result.push({ name, filters: sharedFilters(f) });
  }
  return result;
}
