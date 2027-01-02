'use client';
// Infrastructure role: cost and monitor health, instances, AZ pairs and billed paths.
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { LensState } from '@/app/insights/tabs/shared';
import Widget from '@/components/analytics/Widget';
import type { StatStatus } from '@/components/charts/StatDelta';
import AzHeatmap from '@/components/charts/ztd/AzHeatmap';
import type { RankRow } from '@/lib/analytics/entity-ranking';
import { clusterQuery, type AnalyticsFilters } from '@/lib/analytics/filters';
import type { ScorecardResult } from '@/lib/analytics/scorecard';
import { formatBytes, formatUsd } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { lastHourBasis } from './basis';
import { networkWithFilters, pathsHref, searchHref } from './links';
import RankCard, { useExcludedNote } from './RankCard';
import SummaryCard from './SummaryCard';
import type { ViewProps } from './ViewContent';

/**
 * x/y healthy monitors. The scorecard scores a missing availability as full, so a
 * monitor without one is never counted as healthy; "—" when none has one.
 */
function monitorHealth(monitors: ScorecardResult['monitors']): {
  value: string;
  status?: StatStatus;
  unknown: number;
} {
  const known = monitors.filter((m) => m.nhiAvailabilityPct !== null);
  if (known.length === 0) return { value: '—', unknown: 0 };
  const healthy = known.filter((m) => m.status === 'ok').length;
  const unknown = monitors.length - known.length;
  return {
    value: `${healthy}/${monitors.length}`,
    // With some unconfirmed, only a monitor that is not ok gives a verdict.
    status: healthy === monitors.length ? 'ok' : healthy === known.length ? undefined : healthy === 0 ? 'danger' : 'warn',
    unknown,
  };
}

export default function InfraView({ data, error, filters }: ViewProps<'infra'> & { filters: AnalyticsFilters }) {
  const { t } = useLanguage();
  const usd = (n: number) => formatUsd(n, t);
  const router = useRouter();
  const excluded = useExcludedNote();
  const scorecard = usePolling<ScorecardResult>(`/api/analytics/scorecard?buckets=12${clusterQuery(filters.cluster)}`);
  const pending = error ? '—' : '…';
  const health = scorecard.data
    ? monitorHealth(scorecard.data.monitors)
    : { value: scorecard.error ? '—' : '…', status: undefined, unknown: 0 };
  const networkLink = networkWithFilters(filters);
  // A null share means the window held no traffic at all: there is no cost or share to state.
  const traffic = data?.instances.excludedShare === null ? null : data;
  const none = data ? '—' : pending;
  const unknownAz = excluded('home.excluded.az', data?.az.unknownShare);

  const billedBytes = new Map(data?.billed.map((p) => [p.key, p.bytes]));
  const billed: RankRow[] | null = data
    ? data.billed.map((p) => ({
        key: p.key, name: p.name, sub: t(p.hint), namespace: null,
        total: p.usd, aux: null, spark: [], edgeHash: p.edgeHash,
      }))
    : null;

  return (
    <>
      <div className="ui-stat-row grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          testId="summary-card-cost"
          href="/cost"
          label={t('overview.summary.monthlyCost')}
          value={traffic ? usd(traffic.monthlyUsd) : none}
          error={!data && error !== null}
        />
        <SummaryCard
          testId="summary-card-billed"
          href="/insights?tab=efficiency"
          label={t('overview.summary.billedRatio')}
          value={traffic ? `${(traffic.billedRatio * 100).toFixed(0)}%` : none}
          error={!data && error !== null}
        />
        <SummaryCard
          testId="summary-card-monitors"
          href="/monitors"
          label={t('overview.summary.monitors')}
          value={health.value}
          status={health.status}
          analysisHint={{ kind: 'collection' }}
          sub={health.unknown > 0 ? t('home.monitors.unknown', { n: health.unknown }) : undefined}
          basis={lastHourBasis(t, filters.cluster)}
          error={scorecard.error !== null}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <RankCard
          testId="rank-instances"
          title={t('home.rank.instances')}
          rows={data?.instances.rows ?? null}
          error={error}
          totalHeader={t('home.col.transferred')}
          auxHeader={t('home.col.share')}
          formatTotal={formatBytes}
          hrefOf={(row) => searchHref(row.name)}
          footnote={excluded('home.excluded.instance', data?.instances.excludedShare)}
        />
        <Widget
          title={t('home.rank.az')}
          testId="rank-az"
          className="min-w-0"
          actions={
            <Link href={networkLink} className="text-xs font-medium text-muted hover:underline">
              {t('nav.network')}
            </Link>
          }
        >
          <LensState loading={!data} error={data ? null : error}>
            <AzHeatmap cells={data?.az.cells ?? []} onSelect={() => router.push(networkLink)} />
            {unknownAz ? <p className="mt-2 text-xs text-muted">{unknownAz}</p> : null}
          </LensState>
        </Widget>
        <RankCard
          testId="rank-billed"
          title={t('home.rank.billed')}
          basis={t('home.basis.rangeCost')}
          rows={billed}
          error={error}
          totalHeader={t('home.col.usd')}
          auxHeader={t('home.col.transferred')}
          formatTotal={usd}
          formatAux={(row) => formatBytes(billedBytes.get(row.key) ?? 0)}
          hrefOf={(row) => (row.edgeHash ? pathsHref(row.edgeHash) : null)}
        />
      </div>
    </>
  );
}
