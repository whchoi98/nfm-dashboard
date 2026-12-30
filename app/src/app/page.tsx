'use client';
// Operations home: role tabs, "needs attention now" and the range-aware KPI row,
// the same for every role, above the per-view content.
import { Suspense } from 'react';
import PageIntro from '@/components/PageIntro';
import FilterBar from '@/components/analytics/FilterBar';
import { rangeToBuckets } from '@/lib/analytics/filters';
import { useCollectionStatus } from '@/lib/collection-status';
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
  return <h1 className="text-lg font-semibold">{t('nav.overview')}</h1>;
}

function Home() {
  const { view, setView } = useHomeView();
  const { filters, setFilter, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const status = useCollectionStatus();
  const buckets = rangeToBuckets(filters.range);
  const kpis = usePolling<KpisPayload>(ready ? `/api/kpis?buckets=${buckets}` : null);
  // usePolling keeps the previous range's response while the new one loads.
  const current = kpis.data?.buckets === buckets ? kpis.data : null;
  const kpisFailed = kpis.error !== null;
  const neverCollected = !status.error && status.data !== null && status.data.cycleTs === null;

  // The bottom padding lets the last card scroll clear of the chat button (and the bottom tabs).
  return (
    <div className="flex flex-col gap-4 pb-[calc(3rem+env(safe-area-inset-bottom))] lg:pb-20">
      <Heading />
      <PageIntro page="overview" />
      <ViewTabs view={view} onSelect={setView} />
      <FilterBar
        filters={filters}
        setFilter={setFilter}
        namespaces={namespaces}
        hide={['cluster', 'metric']}
        onReset={resetFilters}
        isDefault={isDefault}
      />
      {neverCollected ? <CollectingCard /> : null}
      <AttentionCard
        status={status}
        namespace={filters.namespace}
        category={filters.category}
        ready={ready}
        onClearNamespace={() => setFilter('namespace', 'all')}
      />
      <KpiRow
        data={current}
        error={kpisFailed}
        filtered={filters.namespace !== 'all' || filters.category !== 'all'}
      />
      <ViewContent view={view} filters={filters} ready={ready} current={current} kpisFailed={kpisFailed} />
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
