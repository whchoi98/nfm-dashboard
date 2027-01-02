'use client';

// /clusters: every EKS cluster side by side, with the figures of its operations home (lib/clusters.ts).
import { Suspense } from 'react';
import Link from 'next/link';
import { withQuery } from '@/app/home/links';
import { LensState } from '@/app/insights/tabs/shared';
import FilterBar from '@/components/analytics/FilterBar';
import StatusMark, { type MarkStatus } from '@/components/cards/StatusMark';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { SortableHeader } from '@/components/SortableHeader';
import { Card } from '@/components/ui/Controls';
import { GRAIN_SWITCH_BUCKETS, rangeToBuckets } from '@/lib/analytics/filters';
import { isUnchecked, type ClusterHours, type ClusterRow, type ClustersPayload, type ClusterState } from '@/lib/clusters';
import { clockTime, formatBytes, formatCount, formatMicros } from '@/lib/format';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useSettings } from '@/lib/settings';
import { usePolling } from '@/lib/use-polling';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import RetransmissionHours from './RetransmissionHours';
import TrafficCharts from './TrafficCharts';

const HOUR = 3_600_000;

const NONE = '—';
const STATE_MARK: Record<ClusterState, MarkStatus> = { ok: 'ok', late: 'warn', empty: 'warn', uncollected: 'unknown' };
const STATES: ClusterState[] = ['empty', 'late', 'ok', 'uncollected'];

const COLUMNS: SortColumn<ClusterRow>[] = [
  { key: 'name', type: 'string', accessor: (c) => c.name },
  { key: 'state', type: 'number', accessor: (c) => STATES.indexOf(c.state) },
  // One critical item outweighs any number of warnings.
  { key: 'attention', type: 'number', accessor: (c) => (isUnchecked(c) ? null : c.critical * 1e6 + c.warn) },
  { key: 'dataTransferred', type: 'number', accessor: (c) => c.dataTransferred },
  { key: 'retransmissions', type: 'number', accessor: (c) => c.retransmissions },
  { key: 'timeouts', type: 'number', accessor: (c) => c.timeouts },
  { key: 'rtt', type: 'number', accessor: (c) => c.rtt },
  { key: 'nodes', type: 'number', accessor: (c) => c.nodes },
  { key: 'lastSeen', type: 'string', accessor: (c) => c.lastSeen },
];

function Attention({ cluster }: { cluster: ClusterRow }) {
  const { t } = useLanguage();
  if (isUnchecked(cluster)) return NONE;
  const analysis = { subject: cluster.name, evidence: t('home.basis.hourPair'),
    hint: { kind: 'attention' as const, view: { cluster: cluster.name, range: '1h' as const, namespace: 'all', category: 'all' } } };
  if (cluster.critical + cluster.warn === 0) return <span className="text-xs font-medium text-muted">{t('clusters.attention.none')}</span>;
  return (
    <span className="flex gap-1.5">
      {cluster.critical > 0 ? <StatusMark status="danger" label={`${t('anomalies.severity.critical')} ${cluster.critical}`} analysis={analysis} /> : null}
      {cluster.warn > 0 ? <StatusMark status="warn" label={`${t('anomalies.severity.warn')} ${cluster.warn}`} analysis={analysis} /> : null}
    </span>
  );
}

function Row({ cluster }: { cluster: ClusterRow }) {
  const { t } = useLanguage();
  const number = (value: number | null, format: (v: number) => string) => (
    <td className="py-2 pr-4 text-right tabular-nums">{value === null ? NONE : format(value)}</td>
  );
  return (
    <tr data-testid={`cluster-${cluster.name}`}>
      <td className="py-2 pr-4 font-medium">
        {cluster.state === 'uncollected' ? cluster.name : (
          <Link href={withQuery('/', { cluster: cluster.name })} className="underline-offset-2 hover:underline">{cluster.name}</Link>
        )}
        {cluster.state === 'ok' ? null : (
          <span className="block max-w-44 whitespace-normal sm:max-w-80 text-xs font-normal text-muted">{t(`clusters.hint.${cluster.state}`)}</span>
        )}
      </td>
      <td className="py-2 pr-4"><StatusMark status={STATE_MARK[cluster.state]} label={t(`clusters.state.${cluster.state}`)}
        analysis={{ subject: cluster.name, hint: { kind: 'clusters', view: { cluster: 'all' } } }} /></td>
      <td className="py-2 pr-4"><Attention cluster={cluster} /></td>
      {number(cluster.dataTransferred, formatBytes)}
      {number(cluster.retransmissions, formatCount)}
      {number(cluster.timeouts, formatCount)}
      {number(cluster.rtt, formatMicros)}
      {number(cluster.nodes, formatCount)}
      <td className="py-2 text-right tabular-nums">{cluster.lastSeen ? clockTime(cluster.lastSeen) : NONE}</td>
    </tr>
  );
}

function Heading() {
  const { t } = useLanguage();
  return <PageHeader page="clusters" title={t('nav.clusters')} actions={<AnalyzeButton topic="clusters" />} />;
}

function Clusters() {
  const { t } = useLanguage();
  const { filters, setFilter, ready } = useAnalyticsFilters();
  const { settings } = useSettings();
  const { data, error, loading } = usePolling<ClustersPayload>(ready ? withQuery('/api/clusters', {
    buckets: String(rangeToBuckets(filters.range)),
    retrans: String(settings.retransThreshold), timeout: String(settings.timeoutThreshold), sigma: String(settings.anomalySigma),
  }) : null);
  const week = usePolling<ClusterHours>('/api/clusters/hours', 300_000);
  const { sorted, sort, onSort } = useSortableRows(data?.clusters ?? [], COLUMNS);
  const waiting = !data && (loading || !ready);
  const header = (key: string, label: string, align?: 'right') =>
    <SortableHeader label={t(label)} columnKey={key} sort={sort} onSort={onSort} align={align} className="py-2 pr-4 last:pr-0" />;

  return (
    <div className="flex flex-col gap-4">
      <Heading />
      <FilterBar filters={filters} setFilter={setFilter} hide={['cluster', 'namespace', 'category', 'metric']} />
      <Card title={t('clusters.table')}>
        <p className="mb-2 text-xs text-muted">{t('clusters.basis')}</p>
        {data && !data.metricsAvailable ? <p className="mb-2 text-sm text-secondary">{t('home.kpi.unavailable')}</p> : null}
        <LensState loading={waiting} error={error} empty={sorted.length === 0} emptyLabel={t('clusters.none')}>
          <div className="overflow-x-auto">
            <table className="ui-table-dense w-full min-w-max border-collapse whitespace-nowrap">
              <thead>
                <tr>
                  {header('name', 'filter.cluster')}
                  {header('state', 'clusters.col.state')}
                  {header('attention', 'clusters.col.attention')}
                  {header('dataTransferred', 'home.kpi.dataTransferred', 'right')}
                  {header('retransmissions', 'kpi.retransmissions', 'right')}
                  {header('timeouts', 'kpi.timeouts', 'right')}
                  {header('rtt', 'monitors.traffic.rtt', 'right')}
                  {header('nodes', 'clusters.col.nodes', 'right')}
                  {header('lastSeen', 'clusters.col.lastSeen', 'right')}
                </tr>
              </thead>
              <tbody>{sorted.map((c) => <Row key={c.name} cluster={c} />)}</tbody>
            </table>
          </div>
        </LensState>
      </Card>
      <Card title={t('clusters.traffic')}>
        <LensState loading={waiting} error={error} empty={data?.metricsAvailable === false && data.traffic.length === 0} emptyLabel={t('home.kpi.unavailable')}>
          <TrafficCharts step={(data?.buckets ?? 0) > GRAIN_SWITCH_BUCKETS ? HOUR : HOUR / 12} names={(data?.clusters ?? []).flatMap((c) => (c.state === 'uncollected' ? [] : c.name))} traffic={data?.traffic ?? []} />
        </LensState>
      </Card>
      <Card title={t('clusters.hours')} testId="clusters-hours">
        <LensState loading={!week.data && week.loading} error={week.error} empty={week.data?.clusters.length === 0} emptyLabel={t('clusters.none')}>
          {week.data ? <RetransmissionHours data={week.data} /> : null}
        </LensState>
      </Card>
    </div>
  );
}

export default function ClustersPage() {
  return (
    <Suspense fallback={<Heading />}>
      <Clusters />
    </Suspense>
  );
}
