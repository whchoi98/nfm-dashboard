'use client';
// Below the key figures: the trends, the selected role view, and the collection. The trends and the last
// one are the same for every role; the error rates come with the answer of the view.
import type { HomePayload, HomeView } from '@/lib/analytics/entity-ranking';
import { lensQuery, type AnalyticsFilters } from '@/lib/analytics/filters';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import { usePolling } from '@/lib/use-polling';
import BottomCards from './BottomCards';
import InfraView from './InfraView';
import KubernetesView from './KubernetesView';
import NetworkView from './NetworkView';
import TrendCards from './TrendCards';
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
  children,
}: {
  view: HomeView | null;
  filters: AnalyticsFilters;
  ready: boolean;
  current: KpisPayload | null;
  kpisFailed: boolean;
  /** The attention list and role selector between trends and the selected role. */
  children?: React.ReactNode;
}) {
  const { t } = useLanguage();
  const url = ready && view ? `/api/home?view=${view}&${lensQuery(filters).slice(1)}` : null;
  const home = usePolling<HomePayload>(url);
  const { data, error } = home;

  return (
    <>
      <TrendCards
        current={current}
        cluster={filters.cluster}
        kpisFailed={kpisFailed}
        errorRates={data?.errorRates ?? null}
        errorRatesFailed={error !== null}
      />
      {children}
      <div
        role="tabpanel"
        id={HOME_PANEL_ID}
        aria-labelledby={view ? homeTabId(view) : undefined}
        className="flex flex-col gap-4"
      >
        {data && error ? <p className="text-sm text-muted">{t('common.error')}</p> : null}
        {!ready ? null : view === 'infra' ? (
          <InfraView data={data?.view === 'infra' ? data : null} error={error} filters={filters} />
        ) : view === 'network' ? (
          <NetworkView data={data?.view === 'network' ? data : null} error={error} filters={filters} />
        ) : view === 'kubernetes' ? (
          <KubernetesView data={data?.view === 'kubernetes' ? data : null} error={error} filters={filters} />
        ) : null}
      </div>
      <BottomCards current={current} cluster={filters.cluster} failed={kpisFailed} />
    </>
  );
}
