'use client';
// Kubernetes role: DNS health, namespaces, service changes and DNS failures.
import { useRouter } from 'next/navigation';
import { LensState } from '@/app/insights/tabs/shared';
import Widget from '@/components/analytics/Widget';
import { useClusters } from '@/components/ClusterContext';
import type { RankRow } from '@/lib/analytics/entity-ranking';
import { lensQuery, type AnalyticsFilters } from '@/lib/analytics/filters';
import type { MoversResult } from '@/lib/analytics/movers';
import { formatBytes, formatCount, timeAgo } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { dnsCovers, dnsFailureRows, dnsFleetFailRate } from '@/lib/overview-metrics';
import type { DnsAggregate } from '@/lib/types';
import { usePolling } from '@/lib/use-polling';
import { networkWithFilters, topologyHref } from './links';
import RankCard, { useExcludedNote } from './RankCard';
import ServiceChanges, { moverFocus } from './ServiceChanges';
import SummaryCard, { statusFor } from './SummaryCard';
import type { ViewProps } from './ViewContent';

// Fleet DNS failure-fraction thresholds (0..1 scale).
const DNS_FAIL_WARN = 0.01;
const DNS_FAIL_DANGER = 0.05;

/** Resolver answers are often under 1 ms, which whole numbers would show as 0 ms. */
const dnsMillis = (ms: number) => `${ms < 10 ? ms.toFixed(2) : Math.round(ms)} ms`;

export default function KubernetesView({ data, error, filters }: ViewProps<'kubernetes'> & { filters: AnalyticsFilters }) {
  const { t } = useLanguage();
  const router = useRouter();
  const excluded = useExcludedNote();
  const movers = usePolling<MoversResult>(
    `/api/analytics/movers${lensQuery({ ...filters, range: '1h' })}&named=1`,
  );
  const dns = usePolling<DnsAggregate>('/api/analytics/dns');
  const clusters = useClusters();
  const off = dns.data !== null && (!dns.data.enabled || !dnsCovers(dns.data, filters.cluster));

  const dnsValue = (format: (d: DnsAggregate) => string) =>
    off ? t('overview.summary.dnsOff') : dns.data ? format(dns.data) : dns.error ? '—' : '…';
  const failRate = off ? null : dnsFleetFailRate(dns.data);
  // The figures are those of every cluster with a query log together. They are named when that is not all.
  const logged = clusters.length > 1 && dns.data?.clusters && clusters.some((c) => !dnsCovers(dns.data!, c)) ? dns.data.clusters : null;
  // Of a chosen cluster that is a sum too, unless only its own queries are logged.
  const merged = clusters.length > 1 && filters.cluster !== 'all' && dns.data?.clusters?.length !== 1;
  const ago = dns.data?.cycleTs ? timeAgo(dns.data.cycleTs, t) : null;
  const dnsBasis =
    off && dns.data?.enabled ? undefined
    : !ago ? t('home.basis.fleetLatestUnknown')
    : logged ? t('home.basis.clustersLatest', { names: logged.join(', '), ago })
    : t(merged ? 'home.basis.dnsMergedLatest' : 'home.basis.fleetLatest', { ago });

  const failures = dns.data && !off ? dnsFailureRows(dns.data) : null;
  const clientIps = new Set(failures?.filter((f) => f.isClientIp).map((f) => f.key));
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
    // Most client IPs have no NFM flow to search for; the DNS tab lists their response codes.
    return clientIps.has(row.key) ? '/insights?tab=dns' : networkWithFilters(filters, { namespace: row.key });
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
          status={statusFor(failRate, DNS_FAIL_WARN, DNS_FAIL_DANGER)}
          basis={dnsBasis}
          error={dns.error !== null}
        />
        <SummaryCard
          testId="summary-card-dns-p95"
          href="/insights?tab=dns"
          label={t('home.dns.p95')}
          value={dnsValue((d) => (d.latency.count > 0 ? dnsMillis(d.latency.p95) : '—'))}
          basis={dnsBasis}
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
            emptyLabel={dns.data?.failures.length ? t('home.empty.dnsFailures') : undefined}
          />
        )}
      </div>
    </>
  );
}
