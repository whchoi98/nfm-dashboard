'use client';
// Network Analytics (Phase 9 Task 2) — pairs of a local and a remote side:
// scope selects + metric toggle + time range on top, a FacetRail (namespace/
// category → lensQuery params, shared with the other analytics pages) on the left, and a dense health-colored pair
// table with inline sparklines. Row click drills down to /flows (namespace
// source scope) or /topology.
import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeftRight } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { MIN_EVENTS } from '@/lib/analytics/aggregate';
import {
  TIME_RANGES,
  type TimeRange,
  lensQuery,
} from '@/lib/analytics/filters';
import {
  DEFAULT_RETRANS_THRESHOLD,
  NET_METRICS,
  SCOPES,
  type NetMetric,
  type NetPair,
  type NetworkAnalyticsResult,
  type Scope,
} from '@/lib/analytics/network-analytics';
import type { TopologySnapshot } from '@/lib/types';
import { CATEGORY_ORDER } from '@/lib/chart-tokens';
import { entityLabel, formatBytes, formatCount, formatMicros, formatNumber, formatRate } from '@/lib/format';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import { Card, Select } from '@/components/ui/Controls';
import FacetRail, { type FacetGroup } from '@/components/analytics/FacetRail';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import FilterTools from '@/components/analytics/FilterTools';
import { ResetFiltersButton } from '@/components/analytics/FilterBar';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import Sparkline from '@/components/charts/Sparkline';
import { SortableHeader } from '@/components/SortableHeader';
import { LensState } from '@/app/insights/tabs/shared';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';

/** Selected-metric cell, formatted per metric unit. */
function metricValue(metric: NetMetric, p: NetPair): string {
  switch (metric) {
    case 'volume':
      return formatBytes(p.bytes);
    case 'throughput':
      return `${formatBytes(p.throughput)}/s`;
    case 'retransmits':
      return formatCount(p.retransmissions);
    case 'rtt':
      return p.rtt == null ? '—' : formatMicros(p.rtt);
  }
}

/** RAW value of the selected metric — sort input (never the formatted string
 *  from `metricValue`). `rtt` stays `null` (not NaN) so it sorts LAST, matching
 *  the pairs' own null-RTT semantics. */
function metricRawValue(metric: NetMetric, p: NetPair): number | null {
  switch (metric) {
    case 'volume':
      return p.bytes;
    case 'throughput':
      return p.throughput;
    case 'retransmits':
      return p.retransmissions;
    case 'rtt':
      return p.rtt;
  }
}

function NetworkPageInner() {
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [src, setSrc] = useState<Scope>(() => SCOPES.find((s) => s === searchParams.get('src')) ?? 'service');
  const [dst, setDst] = useState<Scope>(() => SCOPES.find((s) => s === searchParams.get('dst')) ?? 'service');
  const [metric, setMetric] = useState<NetMetric>(() => NET_METRICS.find((m) => m === searchParams.get('netMetric')) ?? 'volume');
  // ?ns= deep links overwrite the shared namespace on arrival. Namespace and
  // category are applied server-side by applyFlowFilters — same as the hub.
  const { filters, setFilter, applyFilters, resetFilters, isDefault, ready } = useAnalyticsFilters({
    namespace: searchParams.get('ns') ?? undefined,
  });
  const { data, error, loading } = usePolling<NetworkAnalyticsResult>(
    ready ? `/api/network${lensQuery(filters)}&src=${src}&dst=${dst}&metric=${metric}` : null,
  );
  const firstLoad = loading && !data;
  const pairs = data?.pairs ?? [];
  // NFM can report an RTT for a pair, but usually has none: then it is no choice and no column.
  const hasRtt = metric === 'rtt' || pairs.some((p) => p.rtt !== null);

  // The metric-value column tracks whichever metric is currently selected —
  // its accessor must stay in sync so sorting always reflects the visible column.
  const pairColumns: SortColumn<NetPair>[] = useMemo(
    () => [
      { key: 'source', type: 'string', accessor: (p) => p.source },
      { key: 'dest', type: 'string', accessor: (p) => p.dest },
      { key: 'metricValue', type: 'number', accessor: (p) => metricRawValue(metric, p) },
      { key: 'retransRate', type: 'number', accessor: (p) => p.retransRate },
      { key: 'rtt', type: 'number', accessor: (p) => p.rtt },
    ],
    [metric],
  );
  // Default sort = the current metric desc — matches the lens's own pre-sort
  // (server ranks `pairs` desc by the selected metric), so first render is unchanged.
  const { sorted: sortedPairs, sort: pairSort, onSort: onPairSort } = useSortableRows(
    pairs,
    pairColumns,
    { key: 'metricValue', dir: 'desc' },
  );

  // Namespace facet options (with node counts) come from the topology
  // snapshot — stable regardless of the currently selected scopes.
  const { data: topology } = usePolling<TopologySnapshot>('/api/topology');
  const facets: FacetGroup[] = useMemo(() => {
    const nsCounts = new Map<string, number>();
    for (const n of topology?.nodes ?? []) {
      if (n.namespace) nsCounts.set(n.namespace, (nsCounts.get(n.namespace) ?? 0) + 1);
    }
    // A selected namespace stays listed even when the snapshot does not have it.
    const names = new Set(nsCounts.keys());
    if (filters.namespace !== 'all') names.add(filters.namespace);
    return [
      {
        key: 'namespace',
        label: t('filter.namespace'),
        options: [
          { value: 'all', label: t('filter.all') },
          ...[...names]
            .sort((a, b) => a.localeCompare(b))
            .map((ns) => ({ value: ns, label: ns, count: nsCounts.get(ns) })),
        ],
      },
      {
        key: 'category',
        label: t('filter.category'),
        options: [
          { value: 'all', label: t('filter.all') },
          ...CATEGORY_ORDER.map((c) => ({ value: c, label: t(`category.${c}`) })),
        ],
      },
    ];
  }, [topology, filters.namespace, t]);

  // Drill-down pivot: namespace sources land on /flows, everything else on
  // /topology (both routes exist; /flows?ns= is a best-effort deep link).
  const drill = (p: NetPair) => {
    router.push(
      src === 'namespace' && p.source !== 'unknown'
        ? `/flows?ns=${encodeURIComponent(p.source)}`
        : '/topology',
    );
  };

  const scopeOptions = SCOPES.map((s) => ({ value: s, label: t(`scope.${s}`) }));

  return (
    <div data-testid="network-page" className="flex flex-col gap-4">
      <PageHeader page="network" title={t('nav.network')} actions={<AnalyzeButton topic="network" />} />

      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label={t('network.source')}
            value={src}
            onChange={(v) => setSrc(v as Scope)}
            options={scopeOptions}
          />
          <ArrowLeftRight
            size={16}
            strokeWidth={1.5}
            aria-hidden
            className="mb-2.5 shrink-0 text-muted"
          />
          <Select
            label={t('network.dest')}
            value={dst}
            onChange={(v) => setDst(v as Scope)}
            options={scopeOptions}
          />
          <Select
            label={t('filter.range')}
            value={filters.range}
            onChange={(v) => setFilter('range', v as TimeRange)}
            options={TIME_RANGES.map((r) => ({ value: r, label: t(`filter.range.${r}`) }))}
          />
          <ClusterSelect value={filters.cluster} onChange={(v) => setFilter('cluster', v)} />
          {isDefault ? null : <ResetFiltersButton onClick={resetFilters} />}
          {ready ? <FilterTools filters={filters} context={{ page: '/network', src, dst, netMetric: metric }} onApply={applyFilters} /> : null}
          <div
            role="group"
            aria-label={t('filter.metric')}
            className="ml-auto flex flex-wrap gap-1"
          >
            {NET_METRICS.filter((m) => m !== 'rtt' || hasRtt).map((m) => {
              const active = m === metric;
              return (
                <button
                  key={m}
                  type="button"
                  data-testid={`net-metric-${m}`}
                  aria-pressed={active}
                  onClick={() => setMetric(m)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-ink text-white dark:bg-white dark:text-ink'
                      : 'text-secondary hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {t(`netmetric.${m}`)}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <FacetRail
          facets={facets}
          value={{ namespace: filters.namespace, category: filters.category }}
          onChange={(key, val) => setFilter(key as 'namespace' | 'category', val)}
        />

        <Card
          title={t('network.tableTitle')}
          wrap
          action={
            data ? (
              <span className="flex flex-wrap gap-x-4 text-xs tabular-nums text-muted">
                <span>{t('network.pairs', { n: pairs.length })}</span>
                <span>{formatBytes(data.totalBytes)}</span>
                <span data-testid="network-total-retrans">
                  {t('network.retransTotal', { n: data.totalRetrans })}
                </span>
                <span>{formatRate(data.retransRateOverall)}</span>
              </span>
            ) : undefined
          }
        >
          <LensState
            loading={firstLoad}
            error={error}
            empty={pairs.length === 0}
            emptyLabel={t('network.empty')}
          >
            <p className="mb-2 break-keep text-xs text-muted">
              {t('network.retransMarks', { warn: DEFAULT_RETRANS_THRESHOLD / 2, danger: DEFAULT_RETRANS_THRESHOLD, n: MIN_EVENTS })}
            </p>
            <div className="overflow-x-auto">
              <table className="ui-table-dense w-full min-w-[560px]">
                <thead>
                  <tr className="text-left">
                    <SortableHeader label={t('network.col.source')} columnKey="source" sort={pairSort} onSort={onPairSort} className="pr-2" />
                    <SortableHeader label={t('network.col.dest')} columnKey="dest" sort={pairSort} onSort={onPairSort} className="pr-2" />
                    <SortableHeader label={t(`netmetric.${metric}`)} columnKey="metricValue" sort={pairSort} onSort={onPairSort} align="right" className="pr-2" />
                    <SortableHeader label={t('network.col.retrans')} columnKey="retransRate" sort={pairSort} onSort={onPairSort} align="right" className="pr-2" />
                    {hasRtt ? <SortableHeader label={t('network.col.rtt')} columnKey="rtt" sort={pairSort} onSort={onPairSort} align="right" className="pr-2" /> : null}
                    <th className="py-1.5 pl-2 text-xs font-semibold text-muted">{t('network.col.trend')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedPairs.map((p) => (
                    <tr
                      key={`${p.source}→${p.dest}`}
                      tabIndex={0}
                      title={t('network.drillHint')}
                      onClick={() => drill(p)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          drill(p);
                        }
                      }}
                      className="cursor-pointer focus:bg-black/[.03] focus:outline-none dark:focus:bg-white/5"
                    >
                      <td className="max-w-32 truncate py-1.5 pr-3 font-medium sm:max-w-44" title={entityLabel(p.source, t)}>
                        {entityLabel(p.source, t)}
                      </td>
                      <td className="max-w-32 truncate py-1.5 pr-3 sm:max-w-44" title={entityLabel(p.dest, t)}>
                        {entityLabel(p.dest, t)}
                      </td>
                      <td className="whitespace-nowrap py-1.5 pr-2 text-right font-semibold tabular-nums">
                        {metricValue(metric, p)}
                      </td>
                      <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                        {/* In front of the number, so that the numbers stay in one column. */}
                        <span className="inline-flex items-center gap-2">
                          {p.health === 'ok' ? null : <StatusMark status={p.health} label={t(STATUS_WORD[p.health])}
                            analysis={{ subject: `${p.source} → ${p.dest}`,
                              evidence: t('alerts.condition.retrans', { rate: formatRate(p.retransRate) }),
                              hint: { kind: 'traffic' } }} />}
                          {formatNumber(p.retransRate)}
                        </span>
                      </td>
                      {hasRtt ? (
                        <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums text-secondary">
                          {p.rtt == null ? '—' : formatMicros(p.rtt)}
                        </td>
                      ) : null}
                      <td className="py-1.5 pl-2">
                        {/* Lens spark is NEWEST-first — reverse for left→right time. */}
                        <div className="w-24">
                          <Sparkline values={[...p.spark].reverse()} className="h-5" />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </LensState>
        </Card>
      </div>
    </div>
  );
}

// useSearchParams() requires a Suspense boundary — this wrapper is the page's
// actual default export; NetworkPageInner holds all the existing behavior.
export default function NetworkPage() {
  return (
    <Suspense>
      <NetworkPageInner />
    </Suspense>
  );
}
