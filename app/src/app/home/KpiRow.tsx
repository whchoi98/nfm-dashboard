'use client';
// The four CloudWatch KPIs of the selected range, with the network health badge.
import StatusBadge from '@/components/cards/StatusBadge';
import StatDelta from '@/components/charts/StatDelta';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { formatBytes, formatCount, formatMicros } from '@/lib/format';
import {
  kpiStatus,
  RETRANS_DANGER,
  RETRANS_WARN,
  TIMEOUT_DANGER,
  TIMEOUT_WARN,
  type KpisPayload,
  type OverviewKpiKey,
} from '@/lib/overview-metrics';
import { cloudWatchBasis } from './basis';

export default function KpiRow({
  data,
  error,
  cluster,
  filtered,
}: {
  /** The payload of the selected range, or null while there is none. */
  data: KpisPayload | null;
  error: boolean;
  /** The chosen cluster or 'all'. */
  cluster: string;
  /** A namespace or category is selected, which CloudWatch metrics cannot follow. */
  filtered: boolean;
}) {
  const { t } = useLanguage();
  const note = filtered ? t(cluster === 'all' ? 'home.basis.fleet' : 'home.basis.fleetCluster') : undefined;

  const tile = (
    key: OverviewKpiKey,
    format: (v: number) => string,
    thresholds?: [number, number],
    detail?: string,
  ) => {
    const kpi = data?.kpis[key];
    const value = kpi?.value ?? null;
    return (
      <StatDelta
        testId={`kpi-${key}`}
        // The other KPIs are totals of the range; this one is a mean per 5 minutes.
        label={t(key === 'dataTransferred' ? 'home.kpi.dataTransferred' : `kpi.${key}`)}
        value={value !== null ? format(value) : data || error ? '—' : '…'}
        detail={detail}
        deltaPct={kpi?.deltaPct ?? undefined}
        // halfWindowDeltaPct: the mean of the later half of the range against the earlier half.
        compare={t('home.kpi.compare')}
        status={data && thresholds ? kpiStatus(value, ...thresholds, data.buckets) : undefined}
        note={note}
      />
    );
  };

  return (
    <section data-testid="kpi-row" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="ui-section-title">{t('home.kpi.title')}</h2>
          <p className="text-xs text-muted">{cloudWatchBasis(t, cluster)}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-xs text-muted">{t('monitors.nhi')}</span>
          <StatusBadge value={data?.nhi ?? null} testId="nhi-badge" />
        </div>
      </div>
      {error ? <p className="text-sm text-muted">{t('common.error')}</p> : null}
      <div className="ui-stat-row grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tile('dataTransferred', formatBytes)}
        {tile('retransmissions', formatCount, [RETRANS_WARN, RETRANS_DANGER])}
        {tile('timeouts', formatCount, [TIMEOUT_WARN, TIMEOUT_DANGER])}
        {tile(
          'rtt',
          formatMicros,
          undefined,
          data && data.rttP50 != null && data.rttP95 != null
            ? t('overview.rttPercentiles', { p50: formatMicros(data.rttP50), p95: formatMicros(data.rttP95) })
            : undefined,
        )}
      </div>
      {data && !data.metricsAvailable ? (
        <p className="text-xs text-muted">{t('home.kpi.unavailable')}</p>
      ) : null}
      {data?.notCompared?.length ? (
        <p className="text-xs text-muted">{t('home.kpi.notCompared', { names: data.notCompared.join(', ') })}</p>
      ) : null}
    </section>
  );
}
