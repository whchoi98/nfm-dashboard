'use client';
// The lower half of the home page: the selected role view, then the cards common to all views.
import type { HomePayload, HomeView } from '@/lib/analytics/entity-ranking';
import { lensQuery, rangeToBuckets, type AnalyticsFilters } from '@/lib/analytics/filters';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import { usePolling } from '@/lib/use-polling';
import BottomCards from './BottomCards';
import InfraView from './InfraView';
import KubernetesView from './KubernetesView';
import NetworkView from './NetworkView';
import { HOME_PANEL_ID, homeTabId } from './ViewTabs';

export interface ViewProps<V extends HomeView> {
  /** The payload of this view and range, or null while there is none. */
  data: Extract<HomePayload, { view: V }> | null;
  error: string | null;
}

export default function ViewContent({
  view,
  filters,
  ready,
  current,
  kpisFailed,
}: {
  view: HomeView | null;
  filters: AnalyticsFilters;
  ready: boolean;
  current: KpisPayload | null;
  kpisFailed: boolean;
}) {
  const { t } = useLanguage();
  const home = usePolling<HomePayload>(
    ready && view ? `/api/home?view=${view}&${lensQuery(filters).slice(1)}` : null,
  );
  // usePolling keeps the previous view's or range's response while the new one loads.
  const data =
    home.data?.view === view && home.data.buckets === rangeToBuckets(filters.range) ? home.data : null;
  const { error } = home;

  return (
    <>
      <div
        role="tabpanel"
        id={HOME_PANEL_ID}
        aria-labelledby={view ? homeTabId(view) : undefined}
        className="flex flex-col gap-4"
      >
        {data && error ? <p className="text-sm text-ink/60 dark:text-white/60">{t('common.error')}</p> : null}
        {!ready ? null : view === 'infra' ? (
          <InfraView data={data?.view === 'infra' ? data : null} error={error} filters={filters} />
        ) : view === 'network' ? (
          <NetworkView data={data?.view === 'network' ? data : null} error={error} filters={filters} />
        ) : view === 'kubernetes' ? (
          <KubernetesView data={data?.view === 'kubernetes' ? data : null} error={error} filters={filters} />
        ) : null}
      </div>
      <BottomCards
        current={current}
        kpisFailed={kpisFailed}
        errorRates={data?.errorRates ?? null}
        errorRatesFailed={error !== null}
      />
    </>
  );
}
