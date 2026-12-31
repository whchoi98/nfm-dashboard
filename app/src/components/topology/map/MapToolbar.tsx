'use client';
// What the map shows: period, cluster, namespace and metric, the search, and the three view buttons.
import { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import { ResetFiltersButton } from '@/components/analytics/FilterBar';
import { NumberInput, Select } from '@/components/ui/Controls';
import { TIME_RANGES, type AnalyticsFilters, type TimeRange } from '@/lib/analytics/filters';
import { CATEGORY_ORDER, LINK_COLORS } from '@/lib/chart-tokens';
import { formatRate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';
import type { MapFilter, MapMetric, MapThresholds } from '@/lib/topology-map/view';
import { metricName, STATUS_MARK } from './labels';

const METRICS: MapMetric[] = ['bytes', 'retransmissions', 'timeouts'];
const VIEWS: MapFilter[] = ['problems', 'main', 'all'];
/** The buttons of the app's switches (map or matrix, and what the map draws). */
export const switchCls = (active: boolean) => `h-full rounded-md px-3 text-xs font-medium tabular-nums ${
  active
    ? 'bg-ink text-white dark:bg-white dark:text-ink'
    : 'text-secondary hover:bg-black/5 dark:hover:bg-white/10'
}`;
export const switchGroupCls =
  'flex h-9 items-center gap-0.5 rounded-lg border border-black/10 bg-white p-0.5 dark:border-white/15 dark:bg-ink';
const buttonCls =
  'inline-flex h-9 items-center gap-1 rounded-lg border border-black/10 px-3 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10';

export default function MapToolbar({
  filters, setFilter, onReset, isDefault, namespaces, metric, setMetric, rates, setRates,
  view, setView, counts, fresh, onAccept, onSearch,
}: {
  filters: AnalyticsFilters;
  setFilter: <K extends keyof AnalyticsFilters>(k: K, v: AnalyticsFilters[K]) => void;
  onReset: () => void;
  isDefault: boolean;
  namespaces: string[];
  metric: MapMetric;
  setMetric: (metric: MapMetric) => void;
  /** Events per GB as they were typed. */
  rates: { warn: number; danger: number };
  setRates: (rates: { warn: number; danger: number }) => void;
  view: MapFilter;
  setView: (view: MapFilter) => void;
  /** The links that each view draws; null before the first answer. */
  counts: Record<MapFilter, number> | null;
  /** The number of cards without a place. */
  fresh: number;
  onAccept: () => void;
  onSearch: (query: string) => void;
}) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<boolean | null>(null);
  // A category from another page must not filter the map out of sight.
  const open = opened ?? filters.category !== 'all';
  const all = { value: 'all', label: t('filter.all') };
  // A selected namespace stays listed when the latest snapshot does not have it.
  const names = [...new Set([...namespaces, ...(filters.namespace === 'all' ? [] : [filters.namespace])])].sort();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Select
          label={t('filter.range')}
          value={filters.range}
          onChange={(v) => setFilter('range', v as TimeRange)}
          options={TIME_RANGES.map((r) => ({ value: r, label: t(`filter.range.${r}`) }))}
        />
        <ClusterSelect value={filters.cluster} onChange={(v) => setFilter('cluster', v)} />
        <Select
          label={t('filter.namespace')}
          value={filters.namespace}
          onChange={(v) => setFilter('namespace', v)}
          options={[all, ...names.map((n) => ({ value: n, label: n }))]}
        />
        <Select
          label={t('topology.metric')}
          value={metric}
          onChange={(v) => setMetric(v as MapMetric)}
          options={METRICS.map((m) => ({ value: m, label: metricName(t, m) }))}
        />
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(query.trim());
          }}
          className="flex items-end gap-1"
        >
          <label className="flex flex-col gap-1 text-xs font-medium text-muted">
            {t('topology.map.search')}
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('topology.map.searchHint')}
              className="h-9 w-44 rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink outline-none placeholder:text-ink/60 focus:border-chartViolet dark:border-white/15 dark:bg-ink dark:text-white dark:placeholder:text-white/60"
            />
          </label>
          <button type="submit" aria-label={t('topology.map.find')} title={t('topology.map.find')} className={`${buttonCls} w-9 justify-center px-0`}>
            <Search size={14} strokeWidth={1.5} aria-hidden />
          </button>
        </form>
        <button type="button" aria-expanded={open} onClick={() => setOpened(!open)} className={buttonCls}>
          {t('topology.map.settings')}
          <ChevronDown size={14} strokeWidth={1.5} aria-hidden className={open ? 'rotate-180' : ''} />
        </button>
        {isDefault ? null : <ResetFiltersButton onClick={onReset} />}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {fresh > 0 ? (
            <button type="button" onClick={onAccept} title={t('topology.map.freshHint')} className={buttonCls}>
              {t('topology.map.fresh', { n: fresh })}
            </button>
          ) : null}
          <div role="group" aria-label={t('topology.map.view')} className={switchGroupCls}>
            {VIEWS.map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={switchCls(view === v)}>
                {[t(`topology.map.view.${v}`), counts?.[v]].filter((part) => part !== undefined).join(' ')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {open ? (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-card bg-surface p-3 dark:bg-white/5">
          <Select
            label={t('filter.category')}
            value={filters.category}
            onChange={(v) => setFilter('category', v)}
            options={[all, ...CATEGORY_ORDER.map((c) => ({ value: c, label: t(`category.${c}`) }))]}
          />
          <fieldset className="flex items-end gap-2">
            <legend className="mb-1 text-xs font-medium text-muted">{t('topology.map.thresholds')}</legend>
            {(['warn', 'danger'] as const).map((k) => (
              <NumberInput key={k} label={t(`graph.status.${k}`)} value={rates[k]} onChange={(v) => setRates({ ...rates, [k]: v })} />
            ))}
          </fieldset>
        </div>
      ) : null}
    </div>
  );
}

/** Below the map: what the lines mean, with the thresholds that are in use. */
export function MapLegend({ metric, thresholds }: { metric: MapMetric; thresholds: MapThresholds }) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary">
      <li>{t('topology.map.legendWidth', { metric: metricName(t, metric) })}</li>
      {(['ok', 'warn', 'danger'] as const).map((status) => (
        <li key={status} className="flex items-center gap-1.5">
          <span aria-hidden className="h-[3px] w-5 rounded-full" style={{ backgroundColor: LINK_COLORS[theme][status] }} />
          {status === 'ok' ? t('graph.status.ok') : (
            <span>
              <b aria-hidden style={{ color: LINK_COLORS[theme][status] }}>{STATUS_MARK[status]}</b>
              {` ${t('topology.map.legendFrom', { status: t(`graph.status.${status}`), rate: formatRate(thresholds[status]) })}`}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
