'use client';
// Operations home: role tabs, "needs attention now" and the range-aware KPI row,
// the same for every role, above the per-view content.
import { Suspense } from 'react';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import FilterBar from '@/components/analytics/FilterBar';
import { clusterQuery, rangeToBuckets } from '@/lib/analytics/filters';
import { neverCollected, useCollectionStatus } from '@/lib/collection-status';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import { usePolling } from '@/lib/use-polling';
import AttentionCard from './home/AttentionCard';
import CollectingCard from './home/CollectingCard';
import KpiRow from './home/KpiRow';
import { useHomeView } from './home/useHomeView';
import ViewContent from './home/ViewContent';
import ViewTabs from './home/ViewTabs';

function Heading() {
  const { t } = useLanguage();
  return <PageHeader page="overview" title={t('nav.overview')} actions={<AnalyzeButton topic="home" />} />;
}

function Home() {
  const { view, setView } = useHomeView();
  const { filters, setFilter, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const status = useCollectionStatus();
  const buckets = rangeToBuckets(filters.range);
  const kpis = usePolling<KpisPayload>(ready ? `/api/kpis?buckets=${buckets}${clusterQuery(filters.cluster)}` : null);
  const kpisFailed = kpis.error !== null;

  return (
    <div className="flex flex-col gap-4">
      <Heading />
      <ViewTabs view={view} onSelect={setView} />
      <FilterBar
        filters={filters}
        setFilter={setFilter}
        namespaces={namespaces}
        hide={['metric']}
        onReset={resetFilters}
        isDefault={isDefault}
      />
      {neverCollected(status) ? <CollectingCard /> : null}
      <AttentionCard
        status={status}
        cluster={filters.cluster}
        namespace={filters.namespace}
        category={filters.category}
        ready={ready}
        onClear={() => {
          if (filters.namespace !== 'all') setFilter('namespace', 'all');
          if (filters.cluster !== 'all') setFilter('cluster', 'all');
        }}
      />
      <KpiRow
        data={kpis.data}
        error={kpisFailed}
        cluster={filters.cluster}
        filtered={filters.namespace !== 'all' || filters.category !== 'all'}
      />
      <ViewContent view={view} filters={filters} ready={ready} current={kpis.data} kpisFailed={kpisFailed} />
    </div>
  );
}

// useSearchParams() requires a Suspense boundary; the fallback keeps the heading.
export default function HomePage() {
  return (
    <Suspense fallback={<Heading />}>
      <Home />
    </Suspense>
  );
}
