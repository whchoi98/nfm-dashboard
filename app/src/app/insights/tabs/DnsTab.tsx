'use client';
// DNS tab: the last aggregate of the collector, of all clusters or of the chosen one. Range, namespace
// and category do not change it. Without a query log a single card says so in place of the grid.
import { useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { useClusters } from '@/components/ClusterContext';
import { withQuery } from '@/app/home/links';
import { dnsFailStatus, dnsFromResolver, dnsState, dnsTimedIn } from '@/lib/overview-metrics';
import { capSankeyLinks, SANKEY_MAX_LINKS } from '@/lib/analytics/dependencies';
import {
  internalExternalSplit,
  rcodeBreakdown,
  topNxdomainSources,
  topResolvers,
} from '@/lib/analytics/dns-insights';
import type { DnsAggregate, DnsClusterStat, DnsSourceStat } from '@/lib/types';
import { formatCount, formatMillis, timeAgo } from '@/lib/format';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import { SortableHeader } from '@/components/SortableHeader';
import { Card } from '@/components/ui/Controls';
import Widget from '@/components/analytics/Widget';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';
import StatDelta from '@/components/charts/StatDelta';
import Gauge from '@/components/charts/Gauge';
import Sankey from '@/components/charts/Sankey';
import { LensState, type TabProps } from './shared';

/** failRate is a 0–1 fraction (collector/src/dns.ts). */
const formatPct = (v: number) => `${(v * 100).toFixed(1)}%`;

const headCls = 'py-1.5 text-xs font-semibold text-muted';
const numCls = 'whitespace-nowrap py-1.5 pl-3 text-right tabular-nums';

/** A failure rate, with a mark where the operations home has one too. */
function FailRate({ rate, source, cluster }: { rate: number; source: string; cluster?: string }) {
  const { t } = useLanguage();
  const status = dnsFailStatus(rate)!;
  return (
    <span className="inline-flex items-center gap-2">
      {status === 'ok' ? null : <StatusMark status={status} label={t(STATUS_WORD[status])}
        analysis={{ subject: source, evidence: t('dns.resolverCompare.failRate') + ' ' + formatPct(rate),
          hint: { kind: 'dns', view: cluster ? { cluster } : undefined } }} />}
      {formatPct(rate)}
    </span>
  );
}

/**
 * CoreDNS vs Route53 Resolver comparison panel (Task 4). Route53 Resolver
 * query logs carry NO per-query latency, so in production
 * `bySource.resolver.latencySampleCount` is always 0 and its
 * latencyP50/P95 are meaningless zeros — we must never render "0.00 ms" for
 * that case (would present fabricated data). Instead one `noLatency` cell
 * stands for both latencies whenever `latencySampleCount === 0`,
 * source-by-source (so coredns keeps rendering real numbers even if resolver
 * has none). A source without a query has no fail rate either: one cell says so.
 */
export function ResolverCompare({ bySource }: { bySource: DnsAggregate['bySource'] }) {
  const { t } = useLanguage();

  if (!bySource) {
    return (
      <p
        data-testid="dns-resolver-compare-empty"
        className="flex min-h-24 items-center justify-center px-4 text-center text-sm text-muted"
      >
        {t('dns.resolverCompare.awaiting')}
      </p>
    );
  }

  const rows: { key: 'coredns' | 'resolver'; stat: DnsSourceStat }[] = [
    { key: 'coredns', stat: bySource.coredns },
    { key: 'resolver', stat: bySource.resolver },
  ];

  return (
    <div data-testid="dns-resolver-compare">
      <table className="ui-table-dense w-full">
        <thead>
          <tr>
            <th className={`${headCls} text-left`}>{t('common.name')}</th>
            <th className={`${headCls} pl-3 text-right`}>{t('dns.resolverCompare.p50')}</th>
            <th className={`${headCls} pl-3 text-right`}>{t('dns.resolverCompare.p95')}</th>
            <th className={`${headCls} pl-3 text-right`}>{t('dns.resolverCompare.failRate')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, stat }) => (
            <tr key={key}>
              <td className="py-1.5 font-medium">{t(`dns.source.${key}`)}</td>
              {stat.count === 0 ? (
                <td colSpan={3} className="py-1.5 pl-3 text-right text-muted">{t('dns.resolverCompare.noQueries')}</td>
              ) : (
                <>
                  {stat.latencySampleCount === 0 ? (
                    <td colSpan={2} className="py-1.5 pl-3 text-right text-muted">{t('dns.resolverCompare.noLatency')}</td>
                  ) : (
                    <>
                      <td className={numCls}>{formatMillis(stat.latencyP50)}</td>
                      <td className={numCls}>{formatMillis(stat.latencyP95)}</td>
                    </>
                  )}
                  <td className={numCls}><FailRate source={t(`dns.source.${key}`)} rate={stat.failRate} /></td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 break-keep text-xs text-muted">{t('dns.resolverCompare.note')}</p>
    </div>
  );
}

interface ClusterLine { name: string; stat: DnsClusterStat | null }
const CLUSTER_COLUMNS: SortColumn<ClusterLine>[] = [
  { key: 'cluster', type: 'string', accessor: ({ stat, name }) => (stat && stat.cluster === null ? null : name) },
  { key: 'count', type: 'number', accessor: ({ stat }) => stat?.count },
  { key: 'failRate', type: 'number', accessor: ({ stat }) => stat?.failRate },
  { key: 'p95', type: 'number', accessor: ({ stat }) => stat?.p95 },
  { key: 'source', type: 'string', accessor: ({ stat }) => stat?.source },
];

/** Every cluster with its figures; one without a query log stays in the list and says so. */
function ByCluster({ stats, clusters, onCluster }: { stats: DnsClusterStat[]; clusters: string[]; onCluster?: (cluster: string) => void }) {
  const { t } = useLanguage();
  const lines: ClusterLine[] = [
    ...stats.map((stat) => ({ name: stat.cluster ?? t('dns.byCluster.outside'), stat })),
    ...clusters.filter((c) => !stats.some((s) => s.cluster === c)).map((name) => ({ name, stat: null })),
  ];
  const { sorted, sort, onSort } = useSortableRows(lines, CLUSTER_COLUMNS, { key: 'count', dir: 'desc' });
  const header = (key: string, label: string, align?: 'right') =>
    <SortableHeader label={t(label)} columnKey={key} sort={sort} onSort={onSort} align={align} className="pr-4 last:pr-0" />;
  return (
    <div className="overflow-x-auto" data-testid="dns-by-cluster">
      <table className="ui-table-dense w-full min-w-max whitespace-nowrap">
        <thead>
          <tr>
            {header('cluster', 'filter.cluster')}
            {header('failRate', 'dns.resolverCompare.failRate', 'right')}
            {header('count', 'dns.byCluster.queries', 'right')}
            {header('p95', 'dns.byCluster.p95', 'right')}
            {header('source', 'dns.byCluster.source')}
          </tr>
        </thead>
        <tbody>
          {sorted.map(({ name, stat }) => (
            <tr key={name}>
              <td className="py-1.5 pr-4 font-medium max-sm:max-w-32 max-sm:whitespace-normal">
                {stat?.cluster && onCluster ? (
                  <button type="button" className="underline-offset-2 hover:underline" onClick={() => onCluster(stat.cluster!)}>{name}</button>
                ) : name}
              </td>
              <td className={`${numCls} pr-4`}>{stat?.failRate == null ? '—' : <FailRate source={name} cluster={stat.cluster ?? undefined} rate={stat.failRate} />}</td>
              <td className={`${numCls} pr-4`}>{stat ? formatCount(stat.count) : '—'}</td>
              <td className={`${numCls} pr-4`}>{stat?.p95 == null ? '—' : formatMillis(stat.p95)}</td>
              <td className="py-1.5 text-muted">{stat ? t(`dns.source.${stat.source}`) : t('dns.byCluster.none')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 whitespace-normal break-keep text-xs text-muted">{t('dns.byCluster.note')}</p>
    </div>
  );
}

// Of the filters only the cluster concerns the aggregate.
export default function DnsTab({ filters: { cluster }, onCluster }: TabProps) {
  const { t } = useLanguage();
  const configured = useClusters();
  const { data, error, loading } = usePolling<DnsAggregate>(
    withQuery('/api/analytics/dns', { cluster: cluster === 'all' ? undefined : cluster }),
  );
  const firstLoad = loading && !data;

  // Toplist contract: rows pre-sorted desc by value.
  const domainRows: ToplistRow[] = useMemo(
    () =>
      [...(data?.topDomains ?? [])]
        .sort((a, b) => b.count - a.count)
        .slice(0, 12)
        .map((r) => ({
          label: r.name,
          value: r.count,
          sub: t(r.internal ? 'dns.internal' : 'dns.external'),
        })),
    [data, t],
  );

  const typeRows: ToplistRow[] = useMemo(
    () =>
      [...(data?.queryTypes ?? [])]
        .sort((a, b) => b.count - a.count)
        .map((r) => ({ label: r.type, value: r.count })),
    [data],
  );

  // The resolution sankey is collector-built (can't cap at the source): live
  // aggregates carry 500+ links which render as a hairball, so cap client-side
  // to the top links (capSankeyLinks reindexes nodes/links consistently).
  const resolution = useMemo(
    () => (data?.resolution ? capSankeyLinks(data.resolution) : null),
    [data],
  );

  const failureRows: ToplistRow[] = useMemo(
    () =>
      [...(data?.failures ?? [])]
        .filter((r) => r.failRate > 0)
        .sort((a, b) => b.failRate - a.failRate)
        .slice(0, 10)
        .map((r) => ({
          label: r.label,
          value: r.failRate,
          sub: `NXDOMAIN ${formatCount(r.nxdomain)}, SERVFAIL ${formatCount(r.servfail)}`,
          status: 'warn' as const,
        })),
    [data],
  );

  // Deep-dive derivations (Task 4): all pure snapshot lenses over the aggregate.
  const intExt = useMemo(() => internalExternalSplit(data?.topDomains), [data]);

  const nxdomainRows: ToplistRow[] = useMemo(
    () =>
      topNxdomainSources(data?.failures).map((r) => ({
        label: r.label,
        value: r.nxdomain,
        // Over all queries of the source, not only the NXDOMAIN ones.
        sub: t('insights.dns.failShare', { rate: formatPct(r.failRate), n: formatCount(r.total) }),
        status: 'warn' as const,
      })),
    [data, t],
  );

  const rcode = useMemo(() => rcodeBreakdown(data?.failures), [data]);
  const rcodeRows: ToplistRow[] = useMemo(
    () =>
      [
        // rcode names are DNS protocol constants — not translated on purpose.
        { label: 'NXDOMAIN', value: rcode.nxdomain, status: 'warn' as const },
        { label: 'SERVFAIL', value: rcode.servfail, status: 'danger' as const },
      ]
        // A failure that did not occur is no problem to mark.
        .map((r) => (r.value > 0 ? r : { ...r, status: undefined }))
        .sort((a, b) => b.value - a.value),
    [rcode],
  );

  const resolverRows: ToplistRow[] = useMemo(
    () => topResolvers(data?.resolution).map((r) => ({ label: r.label, value: r.value })),
    [data],
  );

  // First load (aggregate not fetched yet): the first cards of the grid with the
  // common skeleton, so `widget-dns-disabled` renders ONLY once the aggregate is
  // loaded and enabled===false, never as a flash while loading.
  // A first-load error falls through to the guidance card (LensState shows it).
  if (!data && !error) {
    return (
      <div
        data-testid="dns-skeleton"
        className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
        aria-busy="true"
      >
        {['latency', 'topDomains', 'queryTypes', 'failures', 'internalExternal', 'nxdomainSources'].map((key) => (
          <Card key={key} title={t(`insights.dns.${key}`)}>
            <LensState loading error={null}>{null}</LensState>
          </Card>
        ))}
      </div>
    );
  }

  const state = data ? dnsState(data, cluster) : 'off';
  if (state === 'uncollected' || state === 'quiet') {
    return (
      <Widget title={t('insights.dns.title')} testId={`widget-dns-${state}`}>
        <div className="flex min-h-24 flex-col items-center justify-center gap-1 px-4 text-center text-sm text-muted">
          <p>{state === 'quiet' ? t('dns.noQueries', { minutes: data!.minutes ?? 0 }) : t('dns.notCollected')}</p>
          {state === 'uncollected' && data!.clusters?.length ? <p>{t('dns.clusters', { names: data!.clusters.join(', ') })}</p> : null}
        </div>
      </Widget>
    );
  }

  // Error / logging-disabled collapse to a single guidance card.
  if (!data || state === 'off') {
    return (
      <div className="grid grid-cols-1 gap-4">
        <Widget title={t('insights.dns.title')} testId="widget-dns-disabled">
          <LensState loading={firstLoad} error={error}>
            <p className="flex min-h-24 items-center justify-center px-4 text-center text-sm text-muted">
              {t('dns.notEnabled')}
            </p>
          </LensState>
        </Widget>
      </div>
    );
  }

  const lat = data.latency;
  const resolverOnly = dnsFromResolver(data);
  const timed = dnsTimedIn(data, configured);

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      <div className="col-span-full flex flex-col gap-1 break-keep text-xs text-muted empty:hidden">
        {data.minutes && data.cycleTs ? (
          <>
            <p data-testid="dns-window">{t('dns.window', { minutes: data.minutes, ago: timeAgo(data.cycleTs, t) })}</p>
            <p data-testid="dns-searched">{t('dns.searched')}</p>
          </>
        ) : null}
        {data.cut ? <p data-testid="dns-cut">{t('dns.cut')}</p> : null}
        {resolverOnly ? <p data-testid="dns-resolver-only">{t('dns.resolverOnly')}</p> : null}
      </div>
      {cluster === 'all' && configured.length > 1 && data.byCluster ? (
        <Widget title={t('dns.byCluster.title')} testId="widget-dns-by-cluster" className="col-span-full">
          <ByCluster stats={data.byCluster} clusters={configured} onCluster={onCluster} />
        </Widget>
      ) : null}
      <Widget title={t('insights.dns.latency')} testId="widget-dns-latency">
        <LensState loading={firstLoad} error={error} empty={lat.count === 0} emptyLabel={resolverOnly ? t('dns.resolverCompare.noLatency') : undefined}>
          <div className="ui-stat-row grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatDelta label={t('insights.latency.p50')} value={formatMillis(lat.p50)} testId="stat-dns-p50" />
            <StatDelta label={t('insights.latency.p90')} value={formatMillis(lat.p90)} testId="stat-dns-p90" />
            <StatDelta label={t('insights.latency.p95')} value={formatMillis(lat.p95)} testId="stat-dns-p95" />
          </div>
          <p className="mt-2 text-xs text-muted" data-testid="dns-latency-max">
            {t('insights.dns.latencyMax', {
              max: formatMillis(lat.max),
              count: formatCount(lat.count),
            })}
          </p>
          {timed.length ? <p className="mt-1 break-keep text-xs text-muted" data-testid="dns-timed">{t('dns.timed', { names: timed.join(', ') })}</p> : null}
        </LensState>
      </Widget>

      <Widget title={t('insights.dns.topDomains')} testId="widget-dns-domains">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={domainRows}
            valueFormatter={formatCount}
            testId="toplist-dns-domains"
            subFit="whole"
            sortable
            valueHeader={t('common.count')}
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.dns.queryTypes')} testId="widget-dns-query-types">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={typeRows}
            valueFormatter={formatCount}
            testId="toplist-dns-query-types"
            sortable
            valueHeader={t('common.count')}
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.dns.failures')} testId="widget-dns-failures">
        <LensState loading={firstLoad} error={error} empty={failureRows.length === 0} emptyLabel={t('home.empty.dnsFailures')}>
          <Toplist
            rows={failureRows}
            valueFormatter={formatPct}
            testId="toplist-dns-failures"
            subFit="below"
            sortable
            valueHeader={t('insights.dns.failRate')}
          />
        </LensState>
      </Widget>

      {resolverOnly ? null : <Widget title={t('insights.dns.internalExternal')} testId="widget-dns-intext">
        <LensState
          loading={firstLoad}
          error={error}
          empty={intExt.internalCount + intExt.externalCount === 0}
        >
          <Gauge
            value={intExt.internalPct}
            max={100}
            label={t('insights.dns.internalShare')}
            valueFormatter={(v) => `${v.toFixed(1)}%`}
          />
          <div className="mt-2 flex justify-center gap-6 text-xs text-muted">
            <span>
              {t('dns.internal')}{' '}
              <span className="font-semibold text-ink tabular-nums dark:text-white">
                {formatCount(intExt.internalCount)}
              </span>
            </span>
            <span>
              {t('dns.external')}{' '}
              <span className="font-semibold text-ink tabular-nums dark:text-white">
                {formatCount(intExt.externalCount)}
              </span>
            </span>
          </div>
        </LensState>
      </Widget>}

      <Widget title={t('insights.dns.nxdomainSources')} testId="widget-dns-nxdomain">
        <LensState loading={firstLoad} error={error} empty={nxdomainRows.length === 0} emptyLabel={t('home.empty.dnsFailures')}>
          <Toplist
            rows={nxdomainRows}
            valueFormatter={formatCount}
            testId="toplist-dns-nxdomain"
            subFit="below"
            sortable
            valueHeader={t('common.count')}
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.dns.rcodeBreakdown')} testId="widget-dns-rcode">
        <LensState
          loading={firstLoad}
          error={error}
          empty={rcode.nxdomain + rcode.servfail === 0}
          emptyLabel={t('home.empty.dnsFailures')}
        >
          <Toplist rows={rcodeRows} valueFormatter={formatCount} testId="toplist-dns-rcode" />
        </LensState>
      </Widget>

      <Widget title={t('insights.dns.resolvers')} testId="widget-dns-resolvers">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={resolverRows}
            valueFormatter={formatCount}
            testId="toplist-dns-resolvers"
            sortable
            valueHeader={t('common.count')}
          />
        </LensState>
      </Widget>

      <Widget title={t('dns.resolverCompare.title')} testId="widget-dns-resolver-compare" wrap>
        <LensState loading={firstLoad} error={error}>
          <ResolverCompare bySource={data.bySource} />
        </LensState>
      </Widget>

      <Widget
        title={t('insights.dns.resolution')}
        testId="widget-dns-resolution"
        className="md:col-span-2"
      >
        <LensState loading={firstLoad} error={error}>
          <Sankey
            data={resolution?.data ?? { nodes: [], links: [] }}
            valueFormatter={formatCount}
            height={320}
          />
          {resolution?.truncated ? (
            <p className="mt-2 text-xs text-muted">
              {t('insights.capFlows', { n: SANKEY_MAX_LINKS })}
            </p>
          ) : null}
        </LensState>
      </Widget>
    </div>
  );
}
