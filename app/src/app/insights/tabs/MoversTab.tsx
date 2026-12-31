'use client';
// Top-movers tab (Phase 7 Task 3): window-over-window deltas per service
// entity — which entities' traffic / retransmissions / timeouts changed most
// vs the prior window (incident triage). One Toplist per metric, rows arrive
// from the lens pre-ranked by absolute change; the delta chip lives in `sub`
// (% up or down, or "new" when there is no prior baseline). A fourth
// "went silent" widget (Phase 11 Task 7) lists entities that dropped to zero
// this window — a crashed / scaled-to-zero incident signal.
import { useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { MIN_EVENTS } from '@/lib/analytics/aggregate';
import { lensQuery } from '@/lib/analytics/filters';
import type { Mover, MoversResult } from '@/lib/analytics/movers';
import { formatBytes, formatCount, formatNumber, MANY_PERCENT, timesOf } from '@/lib/format';
import Widget from '@/components/analytics/Widget';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import ChangeBars from '@/components/charts/ztd/ChangeBars';
import { LensState, type TabProps } from './shared';

interface SectionDef {
  metric: 'DATA_TRANSFERRED' | 'RETRANSMISSIONS' | 'TIMEOUTS';
  field: 'dataTransferred' | 'retransmissions' | 'timeouts';
  testId: string;
  format: (v: number) => string;
  /** A rise of retransmissions or timeouts is a warning; traffic may go either way. */
  badWhenUp: boolean;
}

const SECTIONS: SectionDef[] = [
  { metric: 'DATA_TRANSFERRED', field: 'dataTransferred', testId: 'traffic',
    format: formatBytes, badWhenUp: false },
  { metric: 'RETRANSMISSIONS', field: 'retransmissions', testId: 'retrans',
    format: formatCount, badWhenUp: true },
  { metric: 'TIMEOUTS', field: 'timeouts', testId: 'timeouts',
    format: formatCount, badWhenUp: true },
];

export default function MoversTab({ filters }: TabProps) {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<MoversResult>(
    `/api/analytics/movers${lensQuery(filters)}`,
  );
  const firstLoad = loading && !data;
  // "No change" would be a false verdict when there was nothing to compare with.
  const notCompared = data?.insufficientPrior ? t('common.insufficientPrior') : null;

  const rowsBySection: ToplistRow[][] = useMemo(() => {
    // Delta chip text: "new" when there is no prior baseline (deltaPct null),
    // otherwise arrow + unsigned % + a translated direction word (dual-encoded).
    const deltaText = (m: Mover): string => {
      if (m.deltaPct == null) return t('insights.movers.new');
      if (m.direction === 'flat') return t('insights.movers.flat');
      if (m.deltaPct >= MANY_PERCENT) return t('insights.movers.times', { n: timesOf(m.deltaPct) });
      const pct = formatNumber(Math.abs(m.deltaPct));
      return t(m.direction === 'up' ? 'insights.movers.up' : 'insights.movers.down', { pct });
    };
    return SECTIONS.map(({ field, badWhenUp }) =>
      // Lens order preserved: ranked by |current − prior| desc.
      (data?.[field] ?? []).map((m) => ({
        label: m.label,
        value: m.current,
        sub: deltaText(m),
        status: badWhenUp && m.direction === 'up' && m.current >= MIN_EVENTS ? ('warn' as const) : undefined,
      })),
    );
  }, [data, t]);

  // Went-silent rows: value/bar = prior (what was lost), formatted per the
  // mover's own metric since the union mixes bytes and counts. Errors that
  // stopped are good news, traffic that stopped needs a look.
  const silentRows: ToplistRow[] = useMemo(
    () =>
      (data?.silent ?? []).map((m) => ({
        label: m.label,
        value: m.prior,
        display: (m.metric === 'DATA_TRANSFERRED' ? formatBytes : formatCount)(m.prior),
        sub: t(`metric.${m.metric}`),
        status: m.metric === 'DATA_TRANSFERRED' ? ('warn' as const) : undefined,
      })),
    [data, t],
  );

  return (
    <div
      data-testid="insights-movers-panel"
      className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
    >
      {SECTIONS.map(({ metric, field, format, testId }, i) => (
        <Widget key={metric} title={t(`metric.${metric}`)} testId={`widget-movers-${testId}`}>
          <LensState
            loading={firstLoad}
            error={error}
            empty={rowsBySection[i].length === 0}
            emptyLabel={notCompared ?? t('insights.movers.empty')}
          >
            <p className="mb-2 text-xs text-muted">
              {t('insights.movers.vsPrior')}
            </p>
            <ChangeBars
              rows={(data?.[field] ?? []).map((m) => ({ label: m.label, prior: m.prior, current: m.current }))}
              format={format}
            />
            <div className="mt-3">
              <Toplist
                rows={rowsBySection[i]}
                valueFormatter={format}
                testId={`toplist-movers-${testId}`}
                subFit="whole"
                sortable
                valueHeader={t(`metric.${metric}`)}
              />
            </div>
          </LensState>
        </Widget>
      ))}
      <Widget title={t('insights.movers.silent')} testId="widget-movers-silent">
        <LensState
          loading={firstLoad}
          error={error}
          empty={silentRows.length === 0}
          emptyLabel={notCompared ?? t('insights.movers.silentEmpty')}
        >
          <p className="mb-2 text-xs text-muted">
            {t('insights.movers.vsPrior')}
          </p>
          <Toplist
            rows={silentRows}
            valueFormatter={formatCount}
            testId="toplist-movers-silent"
            subFit="whole"
            sortable
            valueHeader={t('insights.movers.priorValue')}
          />
        </LensState>
      </Widget>
    </div>
  );
}
