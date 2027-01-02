'use client';

// /cost — Cost Explorer (Phase 8 Task 4): a deeper billed-cost view than the
// insights Efficiency tab. Polls /api/cost-explorer with the shared range,
// namespace and category filters:
// window total + monthly run-rate, its trend, billed cost grouped by cluster /
// namespace / monitor / category and savings recommendations.
// All USD figures are estimates derived from cost.ts bytesToUsd, and all but the
// window total are for a month: an hour of most rows costs less than a cent.
import { Suspense, useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { lensQuery } from '@/lib/analytics/filters';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import type { CostExplorerResult } from '@/lib/analytics/cost-explorer';
import { CATEGORY_ORDER, type DestCategory } from '@/lib/chart-tokens';
import { formatBytes, formatUsd, formatUsdExact } from '@/lib/format';
import FilterBar from '@/components/analytics/FilterBar';
import Widget from '@/components/analytics/Widget';
import Toplist from '@/components/analytics/Toplist';
import StatDelta from '@/components/charts/StatDelta';
import CategoryDonut from '@/components/charts/CategoryDonut';
import TimeSeries from '@/components/charts/TimeSeries';
import { LensState } from '@/app/insights/tabs/shared';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';

function CostExplorerPageInner() {
  const { t } = useLanguage();
  const usd = (n: number) => formatUsd(n, t);
  const { filters, setFilter, applyFilters, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const { data, error, loading } = usePolling<CostExplorerResult>(
    ready ? `/api/cost-explorer${lensQuery(filters)}` : null,
  );
  const firstLoad = loading && !data;

  const month = (r: { usd: number }) => r.usd * (data?.monthFactor ?? 1);
  const monthly = { valueFormatter: usd, sortable: true, valueHeader: t('cost.perMonth') };

  // Billed USD per category (free categories are $0 → only billed slices render).
  const donutValues = useMemo(() => {
    if (!data) return null;
    return Object.fromEntries(
      CATEGORY_ORDER.map((c) => [c, (data.byCategory[c]?.usd ?? 0) * data.monthFactor]),
    ) as Record<DestCategory, number>;
  }, [data]);

  const trendSeries = useMemo(
    () => [{ name: t('cost.trendSeries'), points: data?.trend.points ?? [] }],
    [data, t],
  );

  // Without any transfer there is nothing that could have a cost, which is not a cost of 0.
  const amount = (n: number | undefined) => (data?.byNamespace.length ? usd(n ?? 0) : '—');

  return (
    <div data-testid="cost-explorer-page" className="flex flex-col gap-4">
      <PageHeader page="cost" title={t('cost.title')} actions={<AnalyzeButton topic="cost" />} />

      <FilterBar
        filters={filters}
        setFilter={setFilter}
        namespaces={namespaces}
        hide={['metric']}
        tools={ready ? { context: { page: '/cost' }, onApply: applyFilters } : undefined}
        onReset={resetFilters}
        isDefault={isDefault}
      />

      {/* Cards of about the same height stand side by side: the lists of ten rows in the middle. */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Widget title={t('cost.summary')} testId="widget-cost-summary">
          <LensState loading={firstLoad} error={error}>
            <div className="ui-stat-row grid grid-cols-1 gap-3 sm:grid-cols-2">
              <StatDelta
                label={t('cost.windowTotal')}
                value={amount(data?.totalUsd)}
                testId="stat-cost-total"
              />
              <StatDelta
                label={t('cost.monthly')}
                value={amount(data?.monthlyRunRate)}
                testId="stat-cost-monthly"
              />
            </div>
          </LensState>
          {/* They hold for every amount of the page, also when this card has none to show. */}
          <p className="mt-3 break-keep text-xs text-muted">{t('cost.estimateNote')}</p>
          <p className="mt-1 break-keep text-xs text-muted">{t('cost.monthNote')}</p>
        </Widget>

        <Widget title={t('cost.trend')} testId="widget-cost-trend" className="xl:col-span-2">
          <LensState loading={firstLoad} error={error}>
            <TimeSeries series={trendSeries} valueFormatter={formatUsdExact} height={200} />
          </LensState>
        </Widget>

        {(
          [
            ['cluster', 'cost.byCluster', data?.byCluster],
            ['namespace', 'cost.byNamespace', data?.byNamespace],
            ['monitor', 'cost.byMonitor', data?.byMonitor],
          ] as const
        ).map(([id, title, groups]) => (
          <Widget key={id} title={t(title)} testId={`widget-cost-${id}`}>
            <LensState loading={firstLoad} error={error}>
              <Toplist
                rows={(groups ?? []).map((r) => ({ label: r.label, value: month(r), sub: formatBytes(r.bytes) }))}
                testId={`toplist-cost-${id}`}
                subFit="whole"
                {...monthly}
              />
              {id === 'monitor' ? (
                <p className="mt-2 break-keep text-xs text-muted">{t('cost.byMonitorNote')}</p>
              ) : null}
            </LensState>
          </Widget>
        ))}

        <Widget title={t('cost.byCategory')} testId="widget-cost-category">
          <LensState loading={firstLoad} error={error}>
            <CategoryDonut values={donutValues} valueFormatter={usd} />
          </LensState>
        </Widget>

        <Widget title={t('cost.savings')} testId="widget-cost-savings" className="md:col-span-2">
          <LensState loading={firstLoad} error={error}>
            <Toplist
              rows={(data?.savings ?? []).map((s) => ({ label: s.label, value: month(s), sub: t(s.hint) }))}
              testId="toplist-cost-savings"
              subFit="below"
              {...monthly}
            />
          </LensState>
        </Widget>
      </div>
    </div>
  );
}

// useSearchParams() (via useAnalyticsFilters) requires a Suspense boundary.
export default function CostExplorerPage() {
  return (
    <Suspense>
      <CostExplorerPageInner />
    </Suspense>
  );
}
