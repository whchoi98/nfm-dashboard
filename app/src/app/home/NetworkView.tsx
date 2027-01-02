'use client';
// Network role: reliability, concentration and breaches, then paths, components and categories.
import { MIN_EVENTS } from '@/lib/analytics/aggregate';
import { clusterQuery, type AnalyticsFilters } from '@/lib/analytics/filters';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from '@/lib/analytics/reliability';
import { scoreStatus, type ScorecardResult } from '@/lib/analytics/scorecard';
import { CATEGORY_COLORS, type DestCategory } from '@/lib/chart-tokens';
import { componentTypeText } from '@/lib/component-name';
import { formatBytes, formatCount } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { lastHourBasis } from './basis';
import { networkWithFilters, pathsHref } from './links';
import RankCard, { useExcludedNote } from './RankCard';
import SummaryCard, { statusFor } from './SummaryCard';
import type { ViewProps } from './ViewContent';

// Lab-scale status thresholds for the number of targets over a threshold.
const BREACH_WARN = 1;
const BREACH_DANGER = 5;

export default function NetworkView({ data, error, filters }: ViewProps<'network'> & { filters: AnalyticsFilters }) {
  const { t } = useLanguage();
  const excluded = useExcludedNote();
  const scorecard = usePolling<ScorecardResult>(`/api/analytics/scorecard?buckets=12${clusterQuery(filters.cluster)}`);
  // A score over no monitors is 0 by construction, not a measurement.
  const overall = scorecard.data && scorecard.data.monitors.length > 0 ? scorecard.data.overall : null;
  const availability = overall?.availabilityPct;
  const pending = error ? '—' : '…';
  // A null share means the window held no traffic at all: no breach count to judge, no share to state.
  const traffic = data?.retransPaths.excludedShare === null ? null : data;
  const none = data ? '—' : pending;
  const breaches = traffic?.breachCount ?? null;

  return (
    <>
      <div className="ui-stat-row grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          testId="summary-card-reliability"
          href="/insights?tab=scorecard"
          label={t('overview.summary.reliability')}
          // The score counts a missing availability as full, so without one it says nothing.
          value={overall && availability != null
            ? `${Math.round(overall.score)}/100`
            : scorecard.data || scorecard.error ? '—' : '…'}
          sub={
            !overall
              ? undefined
              : t('overview.summary.availability', { p: availability?.toFixed(1) ?? '—' })
          }
          status={overall && availability != null ? scoreStatus(overall.score) : undefined}
          analysisHint={{ kind: 'scorecard', view: { range: '1h', namespace: 'all', category: 'all' } }}
          basis={lastHourBasis(t, filters.cluster)}
          error={scorecard.error !== null}
        />
        <SummaryCard
          testId="summary-card-concentration"
          href="/insights?tab=dependencies"
          label={t('overview.summary.concentration')}
          value={traffic ? `${(traffic.topShare * 100).toFixed(0)}%` : none}
          error={!data && error !== null}
        />
        <SummaryCard
          testId="summary-card-breaches"
          href="/insights?tab=reliability"
          label={t('home.breaches')}
          basis={t('home.basis.breach', { retrans: DEFAULT_RETRANS_RATE, timeout: DEFAULT_TIMEOUT_RATE, n: MIN_EVENTS })}
          value={breaches !== null ? formatCount(breaches) : none}
          status={statusFor(breaches, BREACH_WARN, BREACH_DANGER)}
          analysisHint={{ kind: 'reliability' }}
          error={!data && error !== null}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <RankCard
          testId="rank-retrans-paths"
          title={t('home.rank.retransPaths')}
          rows={data?.retransPaths.rows ?? null}
          error={error}
          totalHeader={t('home.col.retrans')}
          auxHeader={t('home.col.perGb')}
          formatTotal={formatCount}
          // A null share means the window held no traffic at all.
          emptyLabel={data?.retransPaths.excludedShare != null ? t('home.empty.retrans') : undefined}
          hrefOf={(row) => (row.edgeHash ? pathsHref(row.edgeHash) : null)}
        />
        <RankCard
          testId="rank-components"
          title={t('home.rank.components')}
          rows={data?.components.rows.map((row) => ({ ...row, sub: componentTypeText(row.sub, t) })) ?? null}
          error={error}
          totalHeader={t('home.col.transferred')}
          auxHeader={t('home.col.share')}
          formatTotal={formatBytes}
          hrefOf={() => networkWithFilters(filters)}
          footnote={excluded('home.excluded.component', data?.components.excludedShare)}
        />
        <RankCard
          testId="rank-categories"
          title={t('home.rank.categories')}
          rows={data?.categories.rows.map((row) => ({ ...row, name: t(`category.${row.key}`) })) ?? null}
          error={error}
          totalHeader={t('home.col.transferred')}
          auxHeader={t('home.col.share')}
          formatTotal={formatBytes}
          colorOf={(row) => CATEGORY_COLORS[row.key as DestCategory]}
          hrefOf={(row) => networkWithFilters(filters, { category: row.key })}
        />
      </div>
    </>
  );
}
