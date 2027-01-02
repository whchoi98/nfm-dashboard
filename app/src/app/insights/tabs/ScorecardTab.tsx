'use client';
// Reliability scorecard tab (Phase 7 Task 2): per-monitor SLO rows (composite
// score + NHI availability + retrans/timeout rates), overall availability gauge,
// degraded-monitor breach timeline and the worst-services toplist. NHI is often
// all-healthy/sparse in the lab, so every widget degrades to an empty state.
import { useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { lensQuery } from '@/lib/analytics/filters';
import { scoreStatus, type ScorecardResult } from '@/lib/analytics/scorecard';
import { formatBytes, formatCount, formatNumber, formatRate } from '@/lib/format';
import Widget from '@/components/analytics/Widget';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import { useHoverSync } from '@/components/analytics/HoverSync';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';
import Gauge from '@/components/charts/Gauge';
import TimeSeries from '@/components/charts/TimeSeries';
import { breachStatus, LensState, type TabProps } from './shared';

/** One figure of a monitor: what it is, and the number under it. */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-muted">{label}</p>
      <p className="whitespace-nowrap text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export default function ScorecardTab({ filters }: TabProps) {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<ScorecardResult>(
    `/api/analytics/scorecard${lensQuery(filters)}`,
  );
  const firstLoad = loading && !data;
  const { activeT, setActiveT } = useHoverSync();

  const monitors = data?.monitors ?? [];
  const overall = data?.overall;

  const timelineSeries = useMemo(
    () => [
      {
        name: t('insights.scorecard.degradedSeries'),
        points: (data?.breachTimeline ?? []).map((p) => ({ t: p.t, v: p.count })),
      },
    ],
    [data, t],
  );

  // Toplist contract: rows pre-sorted desc by value (the lens already sorts by
  // retransRate desc); rates over a threshold get a mark.
  const worstRows: ToplistRow[] = useMemo(
    () =>
      (data?.worst ?? []).map((r) => ({
        label: r.label,
        value: r.retransRate,
        sub: t('insights.scorecard.timeoutsSub', { rate: formatRate(r.timeoutRate) }),
        status: breachStatus(r),
      })),
    [data, t],
  );

  return (
    <div
      data-testid="insights-scorecard-panel"
      className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
    >
      <Widget title={t('insights.scorecard.overall')} testId="widget-scorecard-overall">
        <LensState
          loading={firstLoad}
          error={error}
          empty={overall?.availabilityPct == null}
          emptyLabel={t('insights.scorecard.noCw')}
        >
          <Gauge
            value={overall?.availabilityPct ?? 0}
            max={100}
            label={t('insights.scorecard.overallLabel')}
            valueFormatter={(n) => `${n.toFixed(1)}%`}
          />
          {/* The score falls with retransmissions and timeouts too, so its verdict is not one on the availability. */}
          {overall ? (
            <p data-testid="scorecard-overall-score" className="mt-2 flex items-center justify-center gap-2 text-sm">
              <span className="text-muted">{t('insights.scorecard.score')}</span>
              <span className="font-semibold tabular-nums">{overall.score.toFixed(0)}</span>
              <StatusMark status={scoreStatus(overall.score)} label={t(STATUS_WORD[scoreStatus(overall.score)])}
                analysis={{ subject: t('insights.scorecard.score'), evidence: overall.score.toFixed(0) + '/100', hint: { kind: 'scorecard' } }} />
            </p>
          ) : null}
        </LensState>
      </Widget>

      <Widget
        title={t('insights.scorecard.monitors')}
        testId="widget-scorecard-monitors"
        className="md:col-span-2 xl:row-span-2"
      >
        <LensState
          loading={firstLoad}
          error={error}
          empty={monitors.length === 0}
          emptyLabel={t('insights.scorecard.empty')}
        >
          <ul className="flex max-h-96 flex-col divide-y divide-black/5 overflow-auto dark:divide-white/10">
            {monitors.map((m) => (
              <li key={m.monitor} data-testid="scorecard-monitor-row" className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium" title={m.monitor}>
                    {m.monitor}
                  </span>
                  <StatusMark status={m.status} label={t(STATUS_WORD[m.status])}
                    analysis={{ subject: m.monitor, evidence: m.score.toFixed(0) + '/100', hint: { kind: 'scorecard' } }} />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                  <Figure label={t('insights.scorecard.score')} value={m.score.toFixed(0)} />
                  <Figure
                    label={t('insights.scorecard.availability')}
                    value={m.nhiAvailabilityPct == null ? t('status.unknown') : `${m.nhiAvailabilityPct.toFixed(1)}%`}
                  />
                  <Figure label={t('insights.scorecard.retransRate')} value={formatNumber(m.retransRate)} />
                  <Figure label={t('insights.scorecard.timeoutRate')} value={formatNumber(m.timeoutRate)} />
                  <Figure label={t('insights.reliability.colBytes')} value={formatBytes(m.bytes)} />
                </div>
              </li>
            ))}
          </ul>
        </LensState>
      </Widget>

      <Widget title={t('insights.scorecard.worst')} testId="widget-scorecard-worst">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={worstRows}
            valueFormatter={formatRate}
            testId="toplist-scorecard-worst"
            subFit="below"
            sortable
            valueHeader={t('insights.scorecard.retransRate')}
          />
        </LensState>
      </Widget>

      <Widget
        title={t('insights.scorecard.breachTimeline')}
        testId="widget-scorecard-timeline"
        className="md:col-span-2 xl:col-span-3"
      >
        <LensState
          loading={firstLoad}
          error={error}
          empty={(data?.breachTimeline ?? []).length === 0}
          emptyLabel={t('insights.scorecard.noCw')}
        >
          <TimeSeries
            series={timelineSeries}
            valueFormatter={formatCount}
            height={220}
            activeT={activeT}
            onActiveTimeChange={setActiveT}
          />
        </LensState>
      </Widget>
    </div>
  );
}
