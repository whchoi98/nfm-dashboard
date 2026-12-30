'use client';
// Reliability tab (Task 4a): summary tiles, retransmission hotspot toplist,
// breach table, NHI timeseries + per-monitor swimlanes and the RTT×retrans
// scatter. The NHI timeseries both PRODUCES the shared HoverSync activeT
// (hover → setActiveT) and reads it back for the header badge/crosshair.
import { useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { lensQuery } from '@/lib/analytics/filters';
import type { ReliabilityLensResult, ReliabilityRow } from '@/lib/analytics/reliability';
import { STATUS } from '@/lib/chart-tokens';
import { entityLabel, formatBytes, formatCount, formatMicros } from '@/lib/format';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import Widget from '@/components/analytics/Widget';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import { useHoverSync } from '@/components/analytics/HoverSync';
import StatDelta from '@/components/charts/StatDelta';
import TimeSeries from '@/components/charts/TimeSeries';
import Swimlane from '@/components/charts/Swimlane';
import Scatter from '@/components/charts/Scatter';
import { SortableHeader } from '@/components/SortableHeader';
import { LensState, type TabProps } from './shared';

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

// Sort on the RAW numeric fields, never the `.toFixed(1)` / `formatBytes` display text.
const BREACH_COLUMNS: SortColumn<ReliabilityRow>[] = [
  { key: 'label', type: 'string', accessor: (r) => r.label },
  { key: 'retransRate', type: 'number', accessor: (r) => r.retransRate },
  { key: 'timeoutRate', type: 'number', accessor: (r) => r.timeoutRate },
  { key: 'bytes', type: 'number', accessor: (r) => r.bytes },
];

export default function ReliabilityTab({ filters }: TabProps) {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<ReliabilityLensResult>(
    `/api/analytics/reliability${lensQuery(filters)}`,
  );
  const firstLoad = loading && !data;
  // Shared crosshair: hovering the NHI timeseries sets activeT (badge next to
  // the widget title + synced reference line on sibling timeseries widgets).
  const { activeT, setActiveT } = useHoverSync();

  const breaches = useMemo(() => data?.breaches ?? [], [data]);
  const breachKeys = useMemo(() => new Set(breaches.map((b) => b.key)), [breaches]);
  // No initial sort key: the server already orders breaches by SEVERITY
  // (max(retransRate/10, timeoutRate/5) desc — see analytics/reliability.ts),
  // so pass the array through unmodified until the user clicks a header.
  const { sorted: sortedBreaches, sort: breachSort, onSort: onBreachSort } = useSortableRows(
    breaches,
    BREACH_COLUMNS,
    { key: null, dir: 'desc' },
  );

  // Toplist contract: rows pre-sorted desc by value (retransRate).
  const hotspotRows: ToplistRow[] = useMemo(
    () =>
      [...(data?.hotspots ?? [])]
        .sort((a, b) => b.retransRate - a.retransRate)
        .slice(0, 10)
        .map((r) => ({
          label: r.label,
          value: r.retransRate,
          sub: t('insights.reliability.retrans', { n: formatCount(r.retransmissions) }),
          status: breachKeys.has(r.key) ? ('danger' as const) : ('ok' as const),
        })),
    [data, breachKeys, t],
  );

  const nhiPoints = data?.nhi.points ?? [];
  const nhiLast = nhiPoints.length > 0 ? nhiPoints[nhiPoints.length - 1] : undefined;
  // nhiTimeline normalizes HealthIndicator to 0 = healthy / 1 = degraded.
  const nhiHealthy = nhiLast ? nhiLast.v === 0 : undefined;

  const scatterPoints = useMemo(
    () =>
      (data?.scatter ?? []).map((p) => ({
        x: p.retransmissions,
        y: p.rtt,
        // Scatter has no size channel — bytes ride along in the tooltip label.
        label: `${entityLabel(p.label, t)}, ${formatBytes(p.bytes)}`,
      })),
    [data, t],
  );

  const rate = (v: number) => `${v.toFixed(1)}/GB`;

  // Pearson r badge over the scatter's points (null = <2 points or zero variance).
  // Dual-encoded: numeric r + qualitative word, with a token-hued dot (never color-alone).
  const corr = data?.correlation;
  const corrStrengthKey =
    corr?.r == null
      ? null
      : Math.abs(corr.r) >= 0.7
        ? 'insights.reliability.correlationStrong'
        : Math.abs(corr.r) >= 0.3
          ? 'insights.reliability.correlationWeak'
          : 'insights.reliability.correlationNone';

  return (
    <div
      data-testid="insights-reliability-panel"
      className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
    >
      <Widget title={t('insights.reliability.summary')} testId="widget-reliability-summary">
        <LensState loading={firstLoad} error={error}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StatDelta
              label={t('insights.reliability.breaches')}
              value={breaches.length}
              status={breaches.length > 0 ? 'danger' : 'ok'}
              testId="stat-reliability-breaches"
            />
            <StatDelta
              label={t('kpi.nhi')}
              value={
                nhiHealthy === undefined
                  ? t('status.unknown')
                  : nhiHealthy
                    ? t('status.healthy')
                    : t('status.degraded')
              }
              status={nhiHealthy === undefined ? undefined : nhiHealthy ? 'ok' : 'danger'}
              spark={nhiPoints.map((p) => p.v)}
              testId="stat-reliability-nhi"
            />
          </div>
        </LensState>
      </Widget>

      <Widget title={t('insights.reliability.hotspots')} testId="widget-reliability-hotspots">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={hotspotRows}
            valueFormatter={rate}
            testId="toplist-reliability-hotspots"
            sortable
            valueHeader={t('insights.reliability.colRetransRate')}
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.reliability.breachesTable')} testId="widget-reliability-breaches">
        <LensState
          loading={firstLoad}
          error={error}
          empty={breaches.length === 0}
          emptyLabel={t('insights.reliability.noBreaches')}
        >
          {/* Capped height: dozens of breach rows must not stretch the bento row. */}
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left">
                  <SortableHeader label={t('insights.reliability.colEntity')} columnKey="label" sort={breachSort} onSort={onBreachSort} className="pr-2" />
                  <SortableHeader label={t('insights.reliability.colRetransRate')} columnKey="retransRate" sort={breachSort} onSort={onBreachSort} className="pr-2" />
                  <SortableHeader label={t('insights.reliability.colTimeoutRate')} columnKey="timeoutRate" sort={breachSort} onSort={onBreachSort} className="pr-2" />
                  <SortableHeader label={t('insights.reliability.colBytes')} columnKey="bytes" sort={breachSort} onSort={onBreachSort} />
                </tr>
              </thead>
              <tbody>
                {sortedBreaches.map((r) => (
                  <tr key={r.key} className="border-t border-black/5 dark:border-white/10">
                    <td className="max-w-48 truncate py-1.5 pr-2 font-medium" title={r.label}>
                      {entityLabel(r.label, t)}
                    </td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.retransRate.toFixed(1)}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{r.timeoutRate.toFixed(1)}</td>
                    <td className="py-1.5 tabular-nums">{formatBytes(r.bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </LensState>
      </Widget>

      <Widget
        title={t('kpi.nhi')}
        testId="widget-reliability-nhi"
        className="md:col-span-2"
        actions={
          activeT ? (
            <span className="text-[11px] tabular-nums text-ink/50 dark:text-white/50">
              {timeLabel(activeT)}
            </span>
          ) : undefined
        }
      >
        <LensState loading={firstLoad} error={error}>
          <TimeSeries
            series={[{ name: t('kpi.nhi'), points: nhiPoints }]}
            valueFormatter={(n) => String(n)}
            height={220}
            activeT={activeT}
            onActiveTimeChange={setActiveT}
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.reliability.monitors')} testId="widget-reliability-swimlanes">
        <LensState loading={firstLoad} error={error}>
          <Swimlane lanes={data?.nhiSwimlanes ?? []} />
        </LensState>
      </Widget>

      <Widget
        title={t('insights.reliability.scatter')}
        testId="widget-reliability-scatter"
        actions={
          corr ? (
            <span
              data-testid="reliability-correlation"
              className="flex items-center gap-1.5 text-[11px] tabular-nums text-ink/50 dark:text-white/50"
            >
              {corr.r === null || corrStrengthKey === null ? (
                t('insights.reliability.correlationNA')
              ) : (
                <>
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: Math.abs(corr.r) >= 0.7 ? STATUS.warn : STATUS.ok }}
                    aria-hidden
                  />
                  {t('insights.reliability.correlation', { r: corr.r.toFixed(2) })},{' '}
                  {t(corrStrengthKey)}
                </>
              )}
            </span>
          ) : undefined
        }
      >
        <LensState loading={firstLoad} error={error}>
          <Scatter
            points={scatterPoints}
            xLabel={t('metric.RETRANSMISSIONS')}
            yLabel={t('metric.ROUND_TRIP_TIME')}
            xFormatter={formatCount}
            yFormatter={formatMicros}
            height={220}
          />
        </LensState>
      </Widget>
    </div>
  );
}
