'use client';
// The four CloudWatch KPIs of the selected range, with the network health badge.
import { ArrowLeftRight, Gauge, Repeat2, RotateCcw, TimerOff, TriangleAlert } from 'lucide-react';
import { requestRefresh } from '@/lib/refresh-bus';
import { lineStyle } from '@/lib/chart-tokens';
import { useTheme } from '@/lib/theme/ThemeContext';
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

const symbols = {
  dataTransferred: { icon: ArrowLeftRight, line: 0 },
  retransmissions: { icon: Repeat2, line: 6 },
  timeouts: { icon: TimerOff, line: 1 },
  rtt: { icon: Gauge, line: 2 },
};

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
  const { theme } = useTheme();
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
        symbol={{ icon: symbols[key].icon, color: lineStyle(symbols[key].line, theme).color }}
        // The other KPIs are totals of the range; this one is a mean per 5 minutes.
        label={t(key === 'dataTransferred' ? 'home.kpi.dataTransferred' : `kpi.${key}`)}
        value={value !== null ? format(value) : data || error ? '—' : '…'}
        detail={detail}
        deltaPct={kpi?.deltaPct ?? undefined}
        // halfWindowDeltaPct: the mean of the later half of the range against the earlier half.
        compare={t('home.kpi.compare')}
        status={data && thresholds ? kpiStatus(value, ...thresholds, data.buckets) : undefined}
        analysisHint={{ kind: 'reliability', view: { cluster, namespace: 'all', category: 'all' } }}
        note={note}
      />
    );
  };

  return (
    <section data-testid="kpi-row" className="flex flex-col gap-3 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 [overflow-wrap:anywhere]">
          <h2 className="ui-section-title">{t('home.kpi.title')}</h2>
          <p className="text-xs text-muted">{cloudWatchBasis(t, cluster)}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {data?.nhi === 0 ? <span className="ui-live-dot mr-0.5" aria-hidden /> : null}
          <span className="text-xs text-muted">{t('monitors.nhi')}</span>
          <StatusBadge value={data?.nhi ?? null} testId="nhi-badge" />
        </div>
      </div>
      {error ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--ui-caution)]/10 px-3 py-2 text-sm text-[var(--ui-caution)]">
          <div className="flex flex-1 basis-56 items-start gap-2">
            <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
            <p className="break-keep">
              <strong className="block font-semibold">{t('common.error')}</strong>
              {t(data ? 'home.kpi.previous' : 'home.kpi.failed')}
            </p>
          </div>
          <button type="button" className="ml-auto inline-flex min-h-9 items-center gap-2 rounded-lg px-2 font-semibold hover:underline" onClick={requestRefresh}>
            <RotateCcw size={14} aria-hidden />{t('common.retry')}
          </button>
        </div>
      ) : null}
      <div className="ui-stat-row ui-home-figures grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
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
