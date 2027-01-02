'use client';

// /monitors/[name] — per-monitor detail with two tabs (?view=):
//  - overview: NHI badge + 4 traffic-summary tiles (AWS semantics: avg/sum/
//    sum/min), NHI striped band + DataTransferred timeseries, each chart with
//    CloudWatch "view in metrics" + "create an alarm" deep links.
//  - historical: metric-filterable FlowTable of the monitor's flows; a row
//    click opens a HopPath sheet (topology EdgeHopPanel pattern).
import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ExternalLink, X } from 'lucide-react';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { cloudWatchCreateAlarmUrl, cloudWatchMetricsUrl } from '@/lib/cloudwatch-url';
import type { FlowEdge, MetricName } from '@/lib/types';
import type { MonitorDetail } from '@/lib/monitors';
import { formatBytes, formatCount, formatMetricValue, formatMicros } from '@/lib/format';
import StatDelta from '@/components/charts/StatDelta';
import TimeSeries from '@/components/charts/TimeSeries';
import StatusBadge from '@/components/cards/StatusBadge';
import FlowTable, { CategoryChip } from '@/components/FlowTable';
import HopPath from '@/components/HopPath';
import NhiBand from '@/components/monitors/NhiBand';
import { Card, Select } from '@/components/ui/Controls';
import { LensState } from '@/app/insights/tabs/shared';

const METRICS: MetricName[] = [
  'DATA_TRANSFERRED',
  'RETRANSMISSIONS',
  'TIMEOUTS',
  'ROUND_TRIP_TIME',
];

const VIEWS = ['overview', 'historical'] as const;
type View = (typeof VIEWS)[number];

/** Route segments arrive percent-encoded; NFM names are URL-safe, so a failed
 *  decode (stray '%') just falls back to the raw segment. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Per-chart CloudWatch console links (AWS console parity): "View in
 *  metrics" + "Create an alarm" for one NFM metric of this monitor. */
function CloudWatchLinks({ monitorArn, metricName }: { monitorArn?: string; metricName: string }) {
  const { t } = useLanguage();
  const linkCls =
    'flex items-center gap-1 whitespace-nowrap text-xs font-medium text-muted hover:text-ink dark:hover:text-white';
  return (
    <div className="flex flex-wrap items-center gap-3">
      <a
        href={cloudWatchMetricsUrl({ monitorArn })}
        target="_blank"
        rel="noopener noreferrer"
        className={linkCls}
      >
        {t('monitors.viewInMetrics')}
        <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
      </a>
      <a
        href={cloudWatchCreateAlarmUrl({ monitorArn, metricName })}
        target="_blank"
        rel="noopener noreferrer"
        className={linkCls}
      >
        {t('monitors.createAlarm')}
        <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
      </a>
    </div>
  );
}

function Overview({ d }: { d: MonitorDetail }) {
  const { t } = useLanguage();
  const { traffic } = d;
  return (
    <section data-testid="monitor-overview" className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatDelta
          testId="monitor-stat-data"
          label={t('monitors.traffic.dataTransferred')}
          value={formatBytes(traffic.dataTransferredAvg)}
        />
        <StatDelta
          testId="monitor-stat-retrans"
          label={t('monitors.traffic.retransmissions')}
          value={formatCount(traffic.retransmissionsSum)}
        />
        <StatDelta
          testId="monitor-stat-timeouts"
          label={t('monitors.traffic.timeouts')}
          value={formatCount(traffic.timeoutsSum)}
        />
        <StatDelta
          testId="monitor-stat-rtt"
          label={t('monitors.traffic.rtt')}
          value={traffic.rttMin != null ? formatMicros(traffic.rttMin) : '—'}
          note={traffic.rttP50 != null && traffic.rttP95 != null ? t('overview.rttPercentiles', {
            p50: formatMicros(traffic.rttP50),
            p95: formatMicros(traffic.rttP95),
          }) : undefined}
        />
      </div>

      <Card
        wrap
        title={t('monitors.nhi')}
        action={<CloudWatchLinks monitorArn={d.monitorArn} metricName="HealthIndicator" />}
      >
        <NhiBand points={d.nhiTimeline.points} />
      </Card>

      <Card
        wrap
        title={t('metric.DATA_TRANSFERRED')}
        action={<CloudWatchLinks monitorArn={d.monitorArn} metricName="DataTransferred" />}
      >
        <TimeSeries
          series={[{ name: t('metric.DATA_TRANSFERRED'), points: d.dataSeries.points }]}
          valueFormatter={formatBytes}
        />
      </Card>
    </section>
  );
}

/** Bottom sheet (mobile) / right sheet (desktop) with the flow's hop path. */
function HopSheet({ flow, onClose }: { flow: FlowEdge; onClose: () => void }) {
  const { t } = useLanguage();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('paths.networkPath')}
      data-testid="monitor-hop-panel"
      className="fixed inset-x-0 bottom-0 z-[60] max-h-[70vh] overflow-y-auto rounded-t-card border border-black/5 bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-lg md:inset-x-auto md:bottom-4 md:right-4 md:top-4 md:max-h-none md:w-[28rem] md:rounded-card md:pb-5 dark:border-white/10 dark:bg-ink"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <CategoryChip category={flow.category} />
          <span className="font-semibold tabular-nums">
            {formatMetricValue(flow.metric, flow.value)}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
      <HopPath edge={flow} metricLabel={t(`metric.${flow.metric}`)} />
    </div>
  );
}

function Historical({ name }: { name: string }) {
  const { t } = useLanguage();
  const [metric, setMetric] = useState('');
  const [selected, setSelected] = useState<FlowEdge | null>(null);
  const { data, error, loading } = usePolling<{ flows: FlowEdge[] }>(
    `/api/flows?monitor=${encodeURIComponent(name)}&limit=200`,
  );
  const flows = useMemo(() => {
    const all = data?.flows ?? [];
    return metric ? all.filter((f) => f.metric === metric) : all;
  }, [data, metric]);

  return (
    <section data-testid="monitor-historical" className="flex flex-col gap-4">
      <Card
        title={t('flows.tableTitle')}
        action={
          <span className="whitespace-nowrap text-xs text-muted">
            {loading && !data ? t('common.loading') : t('flows.count', { n: flows.length })}
          </span>
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <Select
            label={t('monitors.selectMetric')}
            value={metric}
            onChange={setMetric}
            allLabel={t('filter.all')}
            options={METRICS.map((m) => ({ value: m, label: t(`metric.${m}`) }))}
          />
        </div>
        <LensState loading={loading && !data} error={error}>
          <FlowTable flows={flows} onSelect={setSelected} />
        </LensState>
      </Card>
      {selected ? <HopSheet flow={selected} onClose={() => setSelected(null)} /> : null}
    </section>
  );
}

function NotFound({ name }: { name: string }) {
  const { t } = useLanguage();
  return (
    <Card>
      <p className="text-sm text-secondary [overflow-wrap:anywhere]">
        {t('monitors.notFound')}: <span className="font-mono">{name}</span>
      </p>
      <Link
        href="/monitors"
        className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium underline-offset-2 hover:underline"
      >
        <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
        {t('monitors.backToList')}
      </Link>
    </Card>
  );
}

function MonitorDetailContent() {
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams<{ name: string }>();
  const raw = Array.isArray(params.name) ? params.name[0] : params.name;
  const name = safeDecode(raw ?? '');

  // Active tab lives in ?view= (default overview); state is the source of
  // truth after hydration, the URL is kept in sync for deep links.
  const urlView = searchParams?.get('view');
  const [view, setView] = useState<View>(urlView === 'historical' ? 'historical' : 'overview');
  const selectView = (v: View) => {
    setView(v);
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    q.set('view', v);
    router.replace(`${window.location.pathname}?${q.toString()}`, { scroll: false });
  };

  const { data, error, loading } = usePolling<MonitorDetail>(
    `/api/monitors/${encodeURIComponent(name)}`,
  );
  const notFound = error === 'monitor not found';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/monitors"
          aria-label={t('monitors.backToList')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-black/5 dark:hover:bg-white/10"
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
        </Link>
        <h1 className="min-w-0 truncate text-lg font-semibold" title={name}>
          {name}
        </h1>
        <StatusBadge value={data?.nhi ?? null} monitor={name} cluster="all" testId="monitor-nhi-badge" />
        {notFound ? null : (
          <div className="ml-auto">
            <AnalyzeButton topic="monitor" params={{ name }} focus={[name]} />
          </div>
        )}
      </div>

      {notFound ? (
        <NotFound name={name} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('monitors.title')}>
            {VIEWS.map((v) => {
              const isActive = v === view;
              return (
                <button
                  key={v}
                  type="button"
                  data-testid={`monitor-tab-${v}`}
                  aria-pressed={isActive}
                  onClick={() => selectView(v)}
                  className={`min-h-9 rounded-lg border px-4 text-sm font-medium ${
                    isActive
                      ? 'border-transparent bg-ink text-white dark:bg-white dark:text-ink'
                      : 'border-black/10 text-secondary hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10'
                  }`}
                >
                  {t(`monitors.${v}`)}
                </button>
              );
            })}
          </div>

          {view === 'historical' ? (
            <Historical name={name} />
          ) : data && !error ? (
            <Overview d={data} />
          ) : (
            <Card><LensState loading={loading && !data} error={error}>{null}</LensState></Card>
          )}
        </>
      )}
    </div>
  );
}

export default function MonitorDetailPage() {
  // useSearchParams needs a Suspense boundary above it during prerender.
  return (
    <Suspense fallback={<PageFallback />}>
      <MonitorDetailContent />
    </Suspense>
  );
}

function PageFallback() {
  const { t } = useLanguage();
  return <p className="py-8 text-center text-sm text-muted">{t('common.loading')}</p>;
}
