'use client';
// Global analytics-hub filter row: sticky on top from md up, wraps on mobile (not
// sticky there, where it would cover a fifth of the screen). Every hub
// widget reads the same AnalyticsFilters; 'all' is passed as an explicit option
// value (Select's allLabel/"" convention is not used — our sentinel is 'all').
import { Clock3, Gauge, Layers, RotateCcw, Shapes } from 'lucide-react';
import { Select } from '@/components/ui/Controls';
import ClusterSelect from './ClusterSelect';
import FilterTools, { type FilterToolsProps } from './FilterTools';
import { CATEGORY_ORDER } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import {
  type AnalyticsFilters,
  DEFAULT_FILTERS,
  METRIC_NAMES,
  TIME_RANGES,
  type TimeRange,
} from '@/lib/analytics/filters';
import type { MetricName } from '@/lib/types';

export type FilterBarField = 'range' | 'cluster' | 'namespace' | 'category' | 'metric';

export default function FilterBar({
  filters,
  setFilter,
  namespaces = [],
  hide = [],
  onReset,
  isDefault = true,
  tools,
}: {
  filters: AnalyticsFilters;
  setFilter: <K extends keyof AnalyticsFilters>(k: K, v: AnalyticsFilters[K]) => void;
  namespaces?: string[];
  /** Controls to omit, because the page does not follow them. */
  hide?: FilterBarField[];
  onReset?: () => void;
  /** The reset button shows only when this is false. */
  isDefault?: boolean;
  tools?: Omit<FilterToolsProps, 'filters'>;
}) {
  const { t } = useLanguage();
  const show = (f: FilterBarField) => !hide.includes(f);
  const withAll = (values: string[]) => [
    { value: 'all', label: t('filter.everyNamespace') },
    ...values.map((v) => ({ value: v, label: v })),
  ];
  // A selected namespace stays listed even when the current snapshot does not have it.
  const namespaceValues =
    filters.namespace === 'all' || namespaces.includes(filters.namespace)
      ? namespaces
      : [...namespaces, filters.namespace].sort();
  return (
    <div
      data-testid="filter-bar"
      className="ui-filter-bar z-20 md:sticky md:top-14"
    >
      {show('range') ? (
        <Select
          label={t('filter.range')}
          icon={Clock3}
          active={filters.range !== DEFAULT_FILTERS.range}
          value={filters.range}
          onChange={(v) => setFilter('range', v as TimeRange)}
          options={TIME_RANGES.map((r) => ({ value: r, label: t(`filter.range.${r}`) }))}
        />
      ) : null}
      {show('cluster') ? (
        <ClusterSelect compact value={filters.cluster} onChange={(v) => setFilter('cluster', v)} />
      ) : null}
      {show('namespace') ? (
        <Select
          label={t('filter.namespace')}
          icon={Layers}
          active={filters.namespace !== 'all'}
          value={filters.namespace}
          onChange={(v) => setFilter('namespace', v)}
          options={withAll(namespaceValues)}
        />
      ) : null}
      {show('category') ? (
        <Select
          label={t('filter.category')}
          icon={Shapes}
          active={filters.category !== 'all'}
          value={filters.category}
          onChange={(v) => setFilter('category', v)}
          options={[
            { value: 'all', label: t('filter.everyCategory') },
            ...CATEGORY_ORDER.map((c) => ({ value: c, label: t(`category.${c}`) })),
          ]}
        />
      ) : null}
      {show('metric') ? (
        <Select
          label={t('filter.metric')}
          icon={Gauge}
          active={filters.metric !== DEFAULT_FILTERS.metric}
          value={filters.metric}
          onChange={(v) => setFilter('metric', v as MetricName)}
          options={METRIC_NAMES.map((m) => ({ value: m, label: t(`metric.${m}`) }))}
        />
      ) : null}
      {onReset && !isDefault ? <ResetFiltersButton onClick={onReset} /> : null}
      {tools ? <FilterTools {...tools} filters={filters} /> : null}
    </div>
  );
}

export function ResetFiltersButton({ onClick }: { onClick: () => void }) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--ui-accent)] hover:bg-[var(--ui-selected)]"
    >
      <RotateCcw size={14} aria-hidden />
      {t('filter.reset')}
    </button>
  );
}
