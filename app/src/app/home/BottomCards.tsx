'use client';
// Trends, collection status and agent coverage, the same for every role.
import { LensState } from '@/app/insights/tabs/shared';
import { HoverSyncProvider, useHoverSync } from '@/components/analytics/HoverSync';
import Widget from '@/components/analytics/Widget';
import CollectionStatusCard from '@/components/cards/CollectionStatusCard';
import TimeSeries from '@/components/charts/TimeSeries';
import { Card } from '@/components/ui/Controls';
import { STATUS } from '@/lib/chart-tokens';
import { formatNumber } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { ErrorRatePoint, KpisPayload } from '@/lib/overview-metrics';
import CoverageCard from './CoverageCard';
import TrafficWidget from './TrafficWidget';

/** In place of a card's content while there is none: the failure or the skeleton. */
function Pending({ error }: { error: boolean }) {
  return <LensState loading error={error ? 'failed' : null}>{null}</LensState>;
}

/** Retransmissions and timeouts per GB, on the same hover time as the traffic chart. */
function ErrorRateChart({ points }: { points: ErrorRatePoint[] }) {
  const { t } = useLanguage();
  const { activeT, setActiveT } = useHoverSync();
  return (
    <TimeSeries
      series={[
        { name: t('overview.retransRate'), color: STATUS.warn, points: points.map((p) => ({ t: p.t, v: p.retransRate })) },
        { name: t('overview.timeoutRate'), color: STATUS.danger, points: points.map((p) => ({ t: p.t, v: p.timeoutRate })) },
      ]}
      valueFormatter={(n) => formatNumber(n)}
      activeT={activeT}
      onActiveTimeChange={setActiveT}
    />
  );
}

export default function BottomCards({
  current,
  cluster,
  kpisFailed,
  errorRates,
  errorRatesFailed,
}: {
  current: KpisPayload | null;
  /** The chosen cluster or 'all'. */
  cluster: string;
  kpisFailed: boolean;
  errorRates: ErrorRatePoint[] | null;
  errorRatesFailed: boolean;
}) {
  const { t } = useLanguage();
  // One collection and one inventory for the whole account.
  const basis = cluster === 'all' ? undefined : t('home.basis.allClusters');
  return (
    <HoverSyncProvider>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <TrafficWidget traffic={current?.traffic ?? null} error={kpisFailed} cluster={cluster} className="min-w-0" />
        <Widget title={t('overview.goldenSignals')} testId="widget-overview-golden" className="min-w-0">
          {errorRates ? <ErrorRateChart points={errorRates} /> : <Pending error={errorRatesFailed} />}
        </Widget>
        {current ? (
          <>
            <CollectionStatusCard status={current.status} basis={basis} />
            <CoverageCard coverage={current.coverage} basis={basis} />
          </>
        ) : (
          <>
            <Card title={t('overview.collection')}><Pending error={kpisFailed} /></Card>
            <Card title={t('overview.coverage')}><Pending error={kpisFailed} /></Card>
          </>
        )}
      </div>
    </HoverSyncProvider>
  );
}
