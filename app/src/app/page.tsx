'use client';
import { Suspense } from 'react';
import { ArrowDown, TriangleAlert } from 'lucide-react';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import FilterBar from '@/components/analytics/FilterBar';
import type { AttentionView } from '@/lib/analytics/attention';
import { clusterQuery, rangeToBuckets } from '@/lib/analytics/filters';
import { neverCollected, useCollectionStatus } from '@/lib/collection-status';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import { usePolling } from '@/lib/use-polling';
import AttentionCard, { useAttentionView } from './home/AttentionCard';
import CollectingCard from './home/CollectingCard';
import KpiRow from './home/KpiRow';
import { useHomeView } from './home/useHomeView';
import ViewContent from './home/ViewContent';
import ViewTabs from './home/ViewTabs';

// Keep urgency visible even when the charts or an expanded list take a full screen.
function AttentionLink({ attention }: { attention: AttentionView }) {
  const { t } = useLanguage();
  const count = attention.items.length;
  const unavailable = attention.notice === 'stale' || attention.notice === 'failed'
    || attention.notice === 'silent' || attention.alertsFailed || attention.failedQueries
    || attention.notCompared || attention.lacking.length > 0 || attention.silent.length > 0;
  if (!count && !unavailable) return null;
  const urgent = attention.items.some((item) => item.severity === 'critical');
  return (
    <a
      href="#attention"
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold hover:underline sm:gap-2 sm:px-3 sm:text-sm ${
        urgent ? 'bg-[var(--ui-alert)]/10 text-[var(--ui-alert)]' : 'bg-[var(--ui-caution)]/10 text-[var(--ui-caution)]'
      }`}
    >
      <TriangleAlert size={16} aria-hidden />
      {count ? t('home.attention.jump', { n: count }) : t('home.attention.check')}
      <ArrowDown size={14} aria-hidden />
    </a>
  );
}

function Heading({ attention }: { attention?: AttentionView }) {
  const { t } = useLanguage();
  return (
    <PageHeader
      page="overview"
      title={t('nav.overview')}
      actions={
        <>
          {attention ? <AttentionLink attention={attention} /> : null}
          <AnalyzeButton topic="home" />
        </>
      }
    />
  );
}

function Home() {
  const { view, setView } = useHomeView();
  const { filters, setFilter, applyFilters, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const status = useCollectionStatus();
  const buckets = rangeToBuckets(filters.range);
  const kpis = usePolling<KpisPayload>(ready ? `/api/kpis?buckets=${buckets}${clusterQuery(filters.cluster)}` : null);
  const kpisFailed = kpis.error !== null;
  const attention = useAttentionView(status, filters.cluster, filters.namespace, ready);

  return (
    <div className="flex flex-col gap-4">
      <Heading attention={neverCollected(status) && !attention.items.length ? undefined : attention} />
      <FilterBar
        filters={filters}
        setFilter={setFilter}
        namespaces={namespaces}
        hide={['metric']}
        tools={ready ? { context: { page: '/', view: view ?? 'network' }, onApply: applyFilters } : undefined}
        onReset={resetFilters}
        isDefault={isDefault}
      />
      {neverCollected(status) ? <CollectingCard /> : null}
      <KpiRow
        data={kpis.data}
        error={kpisFailed}
        cluster={filters.cluster}
        filtered={filters.namespace !== 'all' || filters.category !== 'all'}
      />
      <ViewContent view={view} filters={filters} ready={ready} current={kpis.data} kpisFailed={kpisFailed}>
        <AttentionCard
          view={attention}
          status={status}
          cluster={filters.cluster}
          namespace={filters.namespace}
          category={filters.category}
          onClear={() => {
            if (filters.namespace !== 'all') setFilter('namespace', 'all');
            if (filters.cluster !== 'all') setFilter('cluster', 'all');
          }}
        />
        <ViewTabs view={view} onSelect={setView} />
      </ViewContent>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<Heading />}>
      <Home />
    </Suspense>
  );
}
