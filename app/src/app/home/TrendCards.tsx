'use client';
// Traffic and error rates over the range, right below the key figures and the same for every role.
import { LensState } from '@/app/insights/tabs/shared';
import { HoverSyncProvider, useHoverSync } from '@/components/analytics/HoverSync';
import Widget from '@/components/analytics/Widget';
import TimeSeries from '@/components/charts/TimeSeries';
import { formatNumber } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { ErrorRatePoint, KpisPayload } from '@/lib/overview-metrics';
import TrafficWidget from './TrafficWidget';

/** Retransmissions and timeouts per GB, on the same hover time as the traffic chart. */
function ErrorRateChart({ points }: { points: ErrorRatePoint[] }) {
  const { t } = useLanguage();
  const { activeT, setActiveT } = useHoverSync();
  return (
    <TimeSeries
      series={[
        { name: t('overview.retransRate'), points: points.map((p) => ({ t: p.t, v: p.retransRate })) },
        // Dashed: the two often run together near zero.
        { name: t('overview.timeoutRate'), dashed: true, points: points.map((p) => ({ t: p.t, v: p.timeoutRate })) },
      ]}
      valueFormatter={(n) => formatNumber(n)}
      activeT={activeT}
      onActiveTimeChange={setActiveT}
    />
  );
}

export default function TrendCards({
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
  return (
    <HoverSyncProvider>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <TrafficWidget data={current} error={kpisFailed} cluster={cluster} className="min-w-0" />
        <Widget title={t('overview.goldenSignals')} testId="widget-overview-golden" className="min-w-0">
          <LensState loading={!errorRates} error={!errorRates && errorRatesFailed ? 'failed' : null}>
            <ErrorRateChart points={errorRates ?? []} />
          </LensState>
        </Widget>
      </div>
    </HoverSyncProvider>
  );
}
