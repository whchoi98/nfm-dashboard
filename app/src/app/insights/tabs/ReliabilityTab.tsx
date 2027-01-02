'use client';
// Reliability tab (Task 4a): summary tiles, retransmission hotspot toplist,
// breach table, NHI (state and timeseries) + per-monitor swimlanes and the RTT×retrans
// scatter. The NHI timeseries both PRODUCES the shared HoverSync activeT
// (hover → setActiveT) and reads it back for the header badge/crosshair.
import { useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { MIN_EVENTS } from '@/lib/analytics/aggregate';
import { lensQuery } from '@/lib/analytics/filters';
import {
  DEFAULT_RETRANS_RATE,
  DEFAULT_TIMEOUT_RATE,
  type ReliabilityLensResult,
  type ReliabilityRow,
} from '@/lib/analytics/reliability';
import { clockTime, entityLabel, formatBytes, formatCount, formatMicros, formatNumber, formatRate } from '@/lib/format';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import Widget from '@/components/analytics/Widget';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import { useHoverSync } from '@/components/analytics/HoverSync';
import StatusBadge from '@/components/cards/StatusBadge';
import StatDelta from '@/components/charts/StatDelta';
import TimeSeries from '@/components/charts/TimeSeries';
import Swimlane from '@/components/charts/Swimlane';
import Scatter from '@/components/charts/Scatter';
import { SortableHeader } from '@/components/SortableHeader';
import { breachStatus, LensState, type TabProps } from './shared';

// Sort on the RAW numeric fields, never the `.toFixed(1)` / `formatBytes` display text.
const BREACH_COLUMNS: SortColumn<ReliabilityRow>[] = [
  { key: 'label', type: 'string', accessor: (r) => r.label },
  { key: 'retransRate', type: 'number', accessor: (r) => r.retransRate },
  { key: 'timeoutRate', type: 'number', accessor: (r) => r.timeoutRate },
  { key: 'bytes', type: 'number', accessor: (r) => r.bytes },
];

const numCls = 'whitespace-nowrap py-1.5 pl-3 text-right tabular-nums';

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
      (data?.hotspots ?? [])
        // One retransmission over a few KB is the highest rate of all, so it must not lead.
        .filter((r) => r.retransmissions >= MIN_EVENTS)
        .sort((a, b) => b.retransRate - a.retransRate)
        .slice(0, 10)
        .map((r) => ({
          label: r.label,
          value: r.retransRate,
          sub: t('insights.reliability.retrans', { n: formatCount(r.retransmissions) }),
          status: breachStatus(r),
        })),
    [data, t],
  );

  const nhiPoints = data?.nhi.points ?? [];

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

  // Pearson r over the scatter's points (null = <2 points or zero variance): the
  // number and a word. A correlation is no status, so it has no status color.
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
          <StatDelta
            label={t('insights.reliability.breaches')}
            value={breaches.length}
            status={breaches.length === 0 ? 'ok' : breaches.some((b) => breachStatus(b) === 'danger') ? 'danger' : 'warn'}
            analysisHint={{ kind: 'reliability' }}
            note={t('home.basis.breach', { retrans: DEFAULT_RETRANS_RATE, timeout: DEFAULT_TIMEOUT_RATE, n: MIN_EVENTS })}
            testId="stat-reliability-breaches"
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.reliability.hotspots')} testId="widget-reliability-hotspots">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={hotspotRows}
            valueFormatter={formatRate}
            testId="toplist-reliability-hotspots"
            subFit="whole"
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
            <table className="ui-table-dense w-full">
              <thead>
                <tr className="text-left">
                  <SortableHeader label={t('insights.reliability.colEntity')} columnKey="label" sort={breachSort} onSort={onBreachSort} />
                  <SortableHeader label={t('insights.reliability.colRetransRate')} columnKey="retransRate" sort={breachSort} onSort={onBreachSort} align="right" className="pl-3" />
                  <SortableHeader label={t('insights.reliability.colTimeoutRate')} columnKey="timeoutRate" sort={breachSort} onSort={onBreachSort} align="right" className="pl-3" />
                  <SortableHeader label={t('insights.reliability.colBytes')} columnKey="bytes" sort={breachSort} onSort={onBreachSort} align="right" className="pl-3" />
                </tr>
              </thead>
              <tbody>
                {sortedBreaches.map((r) => (
                  <tr key={r.key}>
                    {/* max-w-0 gives the name the remaining width; two lines, so that an IP stays readable on a phone. */}
                    <td className="w-full max-w-0 py-1.5 font-medium" title={entityLabel(r.label, t)}>
                      <span className="line-clamp-2 [overflow-wrap:anywhere]">{entityLabel(r.label, t)}</span>
                    </td>
                    <td className={numCls}>{formatNumber(r.retransRate)}</td>
                    <td className={numCls}>{formatNumber(r.timeoutRate)}</td>
                    <td className={numCls}>{formatBytes(r.bytes)}</td>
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
          <span className="flex items-center gap-3">
            {activeT ? <span className="text-xs tabular-nums text-muted">{clockTime(activeT)}</span> : null}
            {/* The latest state. Before the first answer it is not unknown, only not read. */}
            {data ? <StatusBadge value={nhiPoints.at(-1)?.v ?? null} testId="stat-reliability-nhi" /> : null}
          </span>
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
        wrap
        actions={
          corr ? (
            <span
              data-testid="reliability-correlation"
              className="text-xs tabular-nums text-muted"
            >
              {corr.r === null || corrStrengthKey === null
                ? t('insights.reliability.correlationNA')
                : `${t('insights.reliability.correlation', { r: corr.r.toFixed(2) })}, ${t(corrStrengthKey)}`}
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
