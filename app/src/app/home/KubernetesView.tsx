'use client';
// Kubernetes role: DNS health, namespaces, service changes and DNS failures.
import { useRouter } from 'next/navigation';
import { LensState } from '@/app/insights/tabs/shared';
import Widget from '@/components/analytics/Widget';
import { useClusters } from '@/components/ClusterContext';
import type { RankRow } from '@/lib/analytics/entity-ranking';
import { lensQuery, type AnalyticsFilters } from '@/lib/analytics/filters';
import type { MoversResult } from '@/lib/analytics/movers';
import { formatBytes, formatCount, formatMillis, timeAgo } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { dnsCovers, dnsFailStatus, dnsFailureRows, dnsFleetFailRate, dnsFromResolver, dnsState, dnsTimedIn } from '@/lib/overview-metrics';
import type { DnsAggregate } from '@/lib/types';
import { usePolling } from '@/lib/use-polling';
import { networkWithFilters, topologyHref, withQuery } from './links';
import RankCard, { useExcludedNote } from './RankCard';
import ServiceChanges, { moverFocus } from './ServiceChanges';
import SummaryCard from './SummaryCard';
import type { ViewProps } from './ViewContent';

export default function KubernetesView({ data, error, filters }: ViewProps<'kubernetes'> & { filters: AnalyticsFilters }) {
  const { t } = useLanguage();
  const router = useRouter();
  const excluded = useExcludedNote();
  const movers = usePolling<MoversResult>(
    `/api/analytics/movers${lensQuery({ ...filters, range: '1h' })}&named=1`,
  );
  const { cluster } = filters;
  const dns = usePolling<DnsAggregate>(withQuery('/api/analytics/dns', { cluster: cluster === 'all' ? undefined : cluster }));
  const clusters = useClusters();
  const state = dns.data && dnsState(dns.data, cluster);
  const off = state === 'off' || state === 'uncollected';

  const dnsValue = (format: (d: DnsAggregate) => string) =>
    off ? t('overview.summary.dnsOff') : dns.data ? format(dns.data) : dns.error ? '—' : '…';
  const failRate = off ? null : dnsFleetFailRate(dns.data);
  // Of all clusters together only those with a query log count; the DNS tab names them.
  const logged = dns.data ? clusters.filter((c) => dnsCovers(dns.data!, c)).length : 0;
  const ago = dns.data?.cycleTs ? timeAgo(dns.data.cycleTs, t) : null;
  const dnsBasis =
    state === 'uncollected' ? undefined
    : !ago ? t('home.basis.fleetLatestUnknown')
    : cluster !== 'all' ? t(dnsFromResolver(dns.data!) ? 'home.basis.clusterResolver' : 'home.basis.clusterLatest', { name: cluster, ago })
    : clusters.length > 1 && logged < clusters.length ? t('home.basis.clustersLatest', { n: logged, total: clusters.length, ago })
    : t('home.basis.fleetLatest', { ago });
  const timed = dns.data && ago ? dnsTimedIn(dns.data, clusters) : [];
  const timedBasis = timed.length === 0 ? dnsBasis
    : timed.length === 1 ? t('home.basis.clusterLatest', { name: timed[0], ago: ago! })
    : t('home.basis.clustersTimed', { n: timed.length, total: clusters.length, ago: ago! });

  const failures = dns.data && !off ? dnsFailureRows(dns.data) : null;
  const sources = new Map(failures?.map((f) => [f.key, f]));
  const failureRows: RankRow[] | null = failures?.map((f) => ({
    key: f.key,
    name: f.label,
    sub: f.key === 'unknown' ? null : t(f.isClientIp ? 'home.dns.clientIp' : 'home.dns.namespace'),
    namespace: null,
    total: f.failures,
    aux: { kind: 'share', value: f.failRate },
    spark: [],
  })) ?? null;
  const failureHref = (row: RankRow) => {
    if (row.key === 'unknown') return null;
    const { name, isClientIp } = sources.get(row.key)!;
    // Most client IPs have no NFM flow to search for; the DNS tab lists their response codes.
    return isClientIp ? '/insights?tab=dns' : networkWithFilters(filters, { namespace: name });
  };

  const changes = movers.data?.dataTransferred ?? [];

  return (
    <>
      <div className="ui-stat-row grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SummaryCard
          testId="summary-card-dns"
          href="/insights?tab=dns"
          label={t('overview.summary.dns')}
          value={dnsValue(() => (failRate != null ? `${(failRate * 100).toFixed(1)}%` : '—'))}
          status={dnsFailStatus(failRate)}
          analysisHint={{ kind: 'dns' }}
          basis={dnsBasis}
          error={dns.error !== null}
        />
        <SummaryCard
          testId="summary-card-dns-p95"
          href="/insights?tab=dns"
          label={t('home.dns.p95')}
          value={dnsValue((d) => (d.latency.count > 0 ? formatMillis(d.latency.p95) : dnsFromResolver(d) ? t('dns.resolverCompare.noLatency') : '—'))}
          basis={timedBasis}
          error={dns.error !== null}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <RankCard
          testId="rank-namespaces"
          title={t('home.rank.namespaces')}
          rows={data?.namespaces.rows ?? null}
          error={error}
          totalHeader={t('home.col.transferred')}
          auxHeader={t('home.col.share')}
          formatTotal={formatBytes}
          hrefOf={(row) => networkWithFilters(filters, { namespace: row.name })}
          footnote={excluded('home.excluded.k8s', data?.namespaces.excludedShare)}
        />
        <Widget title={t('home.rank.changes')} testId="rank-changes" className="min-w-0">
          <p className="mb-2 text-xs text-muted">{t('home.basis.hourPair')}</p>
          <LensState
            loading={!movers.data}
            error={movers.data ? null : movers.error}
            empty={changes.length === 0}
            emptyLabel={t(movers.data?.insufficientPrior ? 'common.insufficientPrior' : 'insights.movers.empty')}
          >
            {/* The chart has no per-row switch: no mark is clickable if one would do nothing. */}
            <ServiceChanges
              movers={changes}
              cluster={filters.cluster}
              onSelect={
                changes.every((m) => moverFocus(m.key)) ? (key) => router.push(topologyHref(key, filters.cluster)) : undefined
              }
            />
          </LensState>
        </Widget>
        {off ? (
          <Widget title={t('home.rank.dnsFailures')} testId="rank-dns-failures" className="min-w-0">
            {dnsBasis ? <p className="mb-2 text-xs text-muted">{dnsBasis}</p> : null}
            <LensState loading={false} error={null} empty emptyLabel={t('overview.summary.dnsOff')}>{null}</LensState>
          </Widget>
        ) : (
          <RankCard
            testId="rank-dns-failures"
            title={t('home.rank.dnsFailures')}
            basis={dnsBasis}
            rows={failureRows}
            error={dns.error}
            totalHeader={t('home.col.failures')}
            auxHeader={t('insights.dns.failRate')}
            formatTotal={formatCount}
            hrefOf={failureHref}
            // No source at all means no query was read.
            emptyLabel={dns.data?.failures.length ? t('home.empty.dnsFailures')
              : state === 'quiet' ? t('dns.noQueries', { minutes: dns.data?.minutes ?? 0 }) : undefined}
          />
        )}
      </div>
    </>
  );
}
