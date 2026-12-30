'use client';
// The lower half of the former overview, still fed by /api/overview. Removed when
// the per-role views replace it.
import Link from 'next/link';
import AnomalyBadge from '@/components/AnomalyBadge';
import { HoverSyncProvider, useHoverSync } from '@/components/analytics/HoverSync';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import Widget from '@/components/analytics/Widget';
import CollectionStatusCard from '@/components/cards/CollectionStatusCard';
import StatDelta from '@/components/charts/StatDelta';
import TimeSeries, { type TimeSeriesInput } from '@/components/charts/TimeSeries';
import { Card } from '@/components/ui/Controls';
import { formatUsd } from '@/app/insights/tabs/shared';
import { STATUS } from '@/lib/chart-tokens';
import { formatBytes, formatCount } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { ErrorRatePoint, KpisPayload, OverviewSummary } from '@/lib/overview-metrics';
import type { CollectionStatus, Coverage } from '@/lib/types';
import { usePolling } from '@/lib/use-polling';
import LegacySummary, { statusFor } from './LegacySummary';
import TrafficWidget from './TrafficWidget';

interface OverviewData {
  topTalkers: { label: string; usd: number; bytes: number }[];
  breachCount: number;
  errorRates: ErrorRatePoint[];
  status: CollectionStatus | null;
  coverage: Coverage | null;
  /** At-a-glance headline block (Phase 12) — optional so stale APIs degrade to '—'. */
  summary?: OverviewSummary;
}

// Lab-scale status threshold for the breach teaser.
const BREACH_DANGER = 5;

/** Golden-signal strip input: fleet retrans/timeout rate (events per GB) per bucket. */
function errorRateChartSeries(
  errorRates: ErrorRatePoint[],
  labels: { retrans: string; timeout: string },
): TimeSeriesInput[] {
  return [
    { name: labels.retrans, color: STATUS.warn, points: errorRates.map((p) => ({ t: p.t, v: p.retransRate })) },
    { name: labels.timeout, color: STATUS.danger, points: errorRates.map((p) => ({ t: p.t, v: p.timeoutRate })) },
  ];
}

/** Error-rate chart on the same shared hover context as the traffic chart. */
function SyncedErrorRateChart({ series }: { series: TimeSeriesInput[] }) {
  const { activeT, setActiveT } = useHoverSync();
  return (
    <TimeSeries
      series={series}
      valueFormatter={(n) => n.toFixed(1)}
      activeT={activeT}
      onActiveTimeChange={setActiveT}
    />
  );
}

export default function LegacyOverview({
  traffic,
  trafficError,
}: {
  traffic: KpisPayload['traffic'] | null;
  trafficError: boolean;
}) {
  const { t } = useLanguage();
  const { data, loading, error } = usePolling<OverviewData>('/api/overview');
  // Lightweight anomaly-count poll for the badge (default window/thresholds).
  const anomaliesPoll = usePolling<{ anomalies: unknown[] }>('/api/anomalies');
  const anomalyCount = anomaliesPoll.data?.anomalies?.length ?? 0;
  const firstLoad = loading && !data;

  // `?? []` keeps the strip empty-safe if a stale API responds without the field.
  const errorSeries = errorRateChartSeries(data?.errorRates ?? [], {
    retrans: t('overview.retransRate'),
    timeout: t('overview.timeoutRate'),
  });

  const coverage = data?.coverage;
  const taggedCount = coverage?.standalone.filter((s) => s.tagged).length ?? 0;
  const policyCount = coverage?.standalone.filter((s) => s.policyAttached).length ?? 0;

  // Toplist contract: rows pre-sorted desc by value (USD); sub = bytes moved.
  const talkerRows: ToplistRow[] = [...(data?.topTalkers ?? [])]
    .sort((a, b) => b.usd - a.usd)
    .map((r) => ({ label: r.label, value: r.usd, sub: formatBytes(r.bytes) }));

  const breachCount = data?.breachCount ?? 0;

  const insightsLink = (tab: string) => (
    <Link
      href={`/insights?tab=${tab}`}
      className="text-xs font-medium text-ink/60 hover:text-ink hover:underline dark:text-white/60 dark:hover:text-white"
    >
      {t('nav.insights')} →
    </Link>
  );

  const bodyNotice = (text: string) => (
    <p className="flex h-32 items-center justify-center text-sm text-ink/40 dark:text-white/40">
      {text}
    </p>
  );

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <Card>
          <p className="text-sm text-ink/60 dark:text-white/60">{t('common.error')}</p>
        </Card>
      ) : null}

      <LegacySummary summary={data?.summary} firstLoad={firstLoad} />

      <HoverSyncProvider>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          <TrafficWidget traffic={traffic} error={trafficError} className="md:col-span-2" />

          {/* Golden-signal strip: fleet retrans/timeout rate per GB per 5-min bucket. */}
          <Widget title={t('overview.goldenSignals')} testId="widget-overview-golden">
            {firstLoad ? bodyNotice(t('common.loading')) : <SyncedErrorRateChart series={errorSeries} />}
          </Widget>

          <Widget
            title={t('overview.topTalkers')}
            testId="widget-overview-talkers"
            actions={insightsLink('cost')}
          >
            {firstLoad ? (
              bodyNotice(t('common.loading'))
            ) : (
              <Toplist rows={talkerRows} valueFormatter={formatUsd} testId="toplist-overview-talkers" />
            )}
          </Widget>

          <Widget
            title={t('insights.reliability.breaches')}
            testId="widget-overview-breaches"
            actions={insightsLink('reliability')}
          >
            <StatDelta
              testId="stat-overview-breaches"
              label={t('overview.breachesWindow')}
              value={firstLoad ? '…' : formatCount(breachCount)}
              status={data ? statusFor(breachCount, 1, BREACH_DANGER) : undefined}
            />
            {/* Additive anomaly teaser — row only exists when count > 0. */}
            {anomalyCount > 0 ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <AnomalyBadge count={anomalyCount} />
                <Link
                  href="/anomalies"
                  className="text-xs font-medium text-ink/60 hover:text-ink hover:underline dark:text-white/60 dark:hover:text-white"
                >
                  {t('nav.anomalies')} →
                </Link>
              </div>
            ) : null}
          </Widget>

          <CollectionStatusCard status={data?.status ?? null} />

          <Card
            title={t('overview.coverage')}
            action={
              <Link
                href="/agents"
                className="text-xs font-medium text-ink/60 hover:text-ink hover:underline dark:text-white/60 dark:hover:text-white"
              >
                {t('nav.agents')} →
              </Link>
            }
          >
            {coverage ? (
              <dl className="grid grid-cols-2 gap-3">
                <div className="rounded-card bg-white p-3 dark:bg-white/5">
                  <dt className="text-[11px] text-ink/50 dark:text-white/50">{t('overview.eksNodes')}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">{formatCount(coverage.eksNodeCount)}</dd>
                </div>
                <div className="rounded-card bg-white p-3 dark:bg-white/5">
                  <dt className="text-[11px] text-ink/50 dark:text-white/50">{t('overview.standaloneAgents')}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                    {formatCount(coverage.standalone.length)}
                  </dd>
                </div>
                <div className="rounded-card bg-white p-3 dark:bg-white/5">
                  <dt className="text-[11px] text-ink/50 dark:text-white/50">{t('agents.tagged')}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                    {taggedCount}/{coverage.standalone.length}
                  </dd>
                </div>
                <div className="rounded-card bg-white p-3 dark:bg-white/5">
                  <dt className="text-[11px] text-ink/50 dark:text-white/50">{t('agents.policyAttached')}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                    {policyCount}/{coverage.standalone.length}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-ink/40 dark:text-white/40">{t('common.collecting')}</p>
            )}
          </Card>
        </div>
      </HoverSyncProvider>
    </div>
  );
}
