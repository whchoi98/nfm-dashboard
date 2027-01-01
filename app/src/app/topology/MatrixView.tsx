'use client';
// The matrix view of /topology: AdjacencyMatrix with the top edges over /api/topology. The
// cluster and category selects filter the snapshot before either of them sees it (filterTopology).
// Selecting an edge (matrix cell or top-edges row) opens a dialog that fetches /api/paths for
// that edge and renders its HopPath.
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, X } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { clusterQuery } from '@/lib/analytics/filters';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import type { DestCategory, FlowEdge, MetricName, TopoEdge, TopologySnapshot } from '@/lib/types';
import { filterTopology, resolveEdge, type TierLevel } from '@/lib/topology';
import type { HealthLevel } from '@/lib/analytics/edge-health';
import { MIN_EVENTS, RETRANS_RATE_DANGER, RETRANS_RATE_WARN } from '@/lib/analytics/aggregate';
import { CATEGORY_ORDER, STATUS } from '@/lib/chart-tokens';
import { formatMetricValue } from '@/lib/format';
import AdjacencyMatrix from '@/components/topology/AdjacencyMatrix';
import { switchCls, switchGroupCls } from '@/components/topology/map/MapToolbar';
import TopEdgesPanel from '@/components/topology/TopEdgesPanel';
import { useClusters } from '@/components/ClusterContext';
import HopPath from '@/components/HopPath';
import { CategoryChip } from '@/components/FlowTable';
import { Card, Select } from '@/components/ui/Controls';

const METRICS: MetricName[] = ['DATA_TRANSFERRED', 'RETRANSMISSIONS', 'TIMEOUTS', 'ROUND_TRIP_TIME'];
const LEVELS: { value: TierLevel; labelKey: string }[] = [
  { value: 'cluster', labelKey: 'topology.levelCluster' },
  { value: 'namespace', labelKey: 'topology.levelNamespace' },
  { value: 'service', labelKey: 'topology.levelService' },
  { value: 'pod', labelKey: 'topology.levelPod' },
];
const MATRIX_MODES = ['metric', 'health'] as const;
const HEALTH_LEVELS: { value: HealthLevel; labelKey: string }[] = [
  { value: 'service', labelKey: 'topology.levelService' },
  { value: 'namespace', labelKey: 'topology.levelNamespace' },
  { value: 'az', labelKey: 'topology.levelAz' },
  { value: 'vpc', labelKey: 'topology.levelVpc' },
];
const HEALTH_STATUSES = ['ok', 'warn', 'danger'] as const;

/** n most-recent 5-minute grid buckets, newest first (mirrors collector formula).
 *  Duplicated from flows/page.tsx: ddb.ts is server-only (AWS SDK) and can't be
 *  imported into a client component. */
function recentBuckets(n: number): string[] {
  const t = Date.now();
  return Array.from({ length: n }, (_, i) =>
    new Date(Math.floor(t / 300000) * 300000 - i * 300000).toISOString().replace(/\.\d+Z/, 'Z'),
  );
}

// Edge detail dialog: hop path fetched from /api/paths for the selected edge,
// plus its topology metrics and a link to the full /paths page.
// Desktop: right-side sheet. Mobile: bottom sheet.
function EdgeHopPanel({
  edge,
  labelOf,
  onClose,
}: {
  edge: TopoEdge;
  labelOf: (id: string) => string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<{ series: FlowEdge[]; latest: FlowEdge | null }>(
    `/api/paths?edge=${encodeURIComponent(edge.id)}`,
  );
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
      aria-label={t('topology.edgeDetail')}
      data-testid="edge-hop-panel"
      className="fixed inset-x-0 bottom-0 z-[60] max-h-[70vh] overflow-y-auto rounded-t-card border border-black/5 bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-lg md:inset-x-auto md:bottom-4 md:right-4 md:top-4 md:max-h-none md:w-[26rem] md:rounded-card md:pb-5 dark:border-white/10 dark:bg-ink"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="ui-section-title">{t('topology.edgeDetail')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="flex h-8 w-8 items-center justify-center rounded-card text-muted hover:bg-surface dark:hover:bg-white/10"
        >
          <X size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
      <div className="mb-3 flex items-center gap-2 text-sm font-medium">
        <span className="truncate" title={labelOf(edge.source)}>{labelOf(edge.source)}</span>
        <ArrowRight size={14} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
        <span className="truncate" title={labelOf(edge.target)}>{labelOf(edge.target)}</span>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
        <CategoryChip category={edge.category} />
        {edge.targetPort != null ? (
          <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-secondary dark:bg-white/10">
            :{edge.targetPort}
          </span>
        ) : null}
      </div>
      <div className="mb-4 rounded-card bg-surface p-3 dark:bg-white/5">
        {error ? (
          <p className="text-sm text-muted">{t('common.error')}</p>
        ) : loading && !data ? (
          <p className="text-sm text-muted">{t('common.loading')}</p>
        ) : data?.latest ? (
          <HopPath edge={data.latest} />
        ) : (
          <p className="text-sm text-muted">{t('paths.noData')}</p>
        )}
      </div>
      <dl className="flex flex-col gap-2">
        {METRICS.map((m) => (
          <div key={m} className="flex items-center justify-between gap-2 rounded-card bg-surface px-3 py-2 dark:bg-white/5">
            <dt className="text-xs text-muted">{t(`metric.${m}`)}</dt>
            <dd className="text-sm font-semibold tabular-nums">
              {edge.metrics[m] != null ? formatMetricValue(m, edge.metrics[m]!) : '—'}
            </dd>
          </div>
        ))}
      </dl>
      <Link
        href={`/paths?edge=${encodeURIComponent(edge.id)}`}
        className="mt-4 flex h-9 items-center justify-center gap-1.5 rounded-card bg-ink text-xs font-semibold text-white hover:opacity-90 dark:bg-white dark:text-ink"
      >
        {t('topology.viewPath')}
        <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
      </Link>
    </div>
  );
}

export default function MatrixView() {
  const { t } = useLanguage();
  const { data, loading, error } = usePolling<TopologySnapshot>('/api/topology');
  const [level, setLevel] = useState<TierLevel>('namespace');
  const [metric, setMetric] = useState<MetricName>('DATA_TRANSFERRED');
  // The choice of the map and the other pages. '' = all (the Select's allLabel option), here and for the category.
  const choice = useClusterChoice();
  const configured = useClusters();
  const cluster = choice.cluster === 'all' ? '' : choice.cluster;
  const [category, setCategory] = useState<DestCategory | ''>('');
  // Kept as the edge object (not id) so a poll refresh can't blank the panel.
  const [selectedEdge, setSelectedEdge] = useState<TopoEdge | null>(null);

  // 'metric' (default) or 'health' (red, amber, green by connection health). healthLevel is independent of
  // `level` above: buildHealthMatrix keys directly off raw FlowEdge endpoint
  // fields (service/namespace/az/vpc) and has no 'cluster'/'pod' notion, while
  // the tier `level` has no 'az'/'vpc' notion — the two aggregations don't share a type.
  const [matrixMode, setMatrixMode] = useState<'metric' | 'health'>('metric');
  const [healthLevel, setHealthLevel] = useState<HealthLevel>('service');

  // Health mode needs raw FlowEdge[] (buildHealthMatrix consumes them directly); the
  // view otherwise only ever loads a TopologySnapshot. Metric mode never fetches flows.
  const flowsActive = matrixMode === 'health';
  const [flowBucket, setFlowBucket] = useState('');
  useEffect(() => {
    if (!flowsActive) return;
    // Latest COMPLETE bucket (skip the one still being written), same rule as flows/page.tsx.
    const compute = () => recentBuckets(2)[1];
    setFlowBucket(compute());
    const id = setInterval(() => setFlowBucket(compute()), 30000);
    return () => clearInterval(id);
  }, [flowsActive]);
  const { data: flowsData } = usePolling<{ flows: FlowEdge[]; total?: number }>(
    `/api/flows?bucket=${encodeURIComponent(flowBucket)}&limit=1000${clusterQuery(choice.cluster)}`,
    30000,
    flowsActive && !!flowBucket,
  );
  // Each new bucket is a new url without data for a moment: keep the last matrix until then.
  const lastFlows = useRef<{ cluster: string; flows: FlowEdge[]; total?: number }>({ cluster, flows: [] });
  if (flowsData || lastFlows.current.cluster !== cluster) lastFlows.current = { cluster, flows: flowsData?.flows ?? [], total: flowsData?.total };
  const { flows: healthFlows, total: healthTotal } = lastFlows.current;

  const clusters = useMemo(
    // The ones to choose elsewhere, and a chosen one, are listed also when the snapshot does not have them.
    () => [...new Set([...(data?.nodes ?? []).map((n) => n.cluster), ...configured, cluster].filter((c): c is string => !!c))].sort(),
    [data, configured, cluster],
  );
  // Cluster/category scoping applied BEFORE the tier/matrix/top-edges builders.
  const topology = useMemo(
    () => (data ? filterTopology(data, cluster, category) : null),
    [data, cluster, category],
  );

  const labelOf = useMemo(() => {
    const labels = new Map((data?.nodes ?? []).map((n) => [n.id, n.label]));
    return (id: string) => labels.get(id) ?? id;
  }, [data]);

  // Top-edges rows carry a real TopoEdge id.
  const selectEdgeId = (id: string) => {
    const e = topology?.edges.find((x) => x.id === id);
    if (e) setSelectedEdge(e);
  };
  // Matrix cells carry aggregated entity ids → resolve to the heaviest
  // underlying edge for the current metric (within the filtered set).
  const selectPair = (source: string, target: string) => {
    if (!topology) return;
    const e = resolveEdge(topology, level, source, target, metric);
    if (e) setSelectedEdge(e);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <div
          role="group"
          aria-label={t('topology.matrixMode')}
          data-testid="topology-matrix-mode"
          className={switchGroupCls}
        >
          {MATRIX_MODES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={matrixMode === m}
              onClick={() => setMatrixMode(m)}
              data-testid={`topology-matrix-mode-${m}`}
              className={switchCls(matrixMode === m)}
            >
              {m === 'metric' ? t('topology.matrixModeMetric') : t('topology.matrixModeHealth')}
            </button>
          ))}
        </div>
        {matrixMode === 'health' ? (
          <Select
            label={t('topology.level')}
            value={healthLevel}
            onChange={(v) => setHealthLevel(v as HealthLevel)}
            options={HEALTH_LEVELS.map((l) => ({ value: l.value, label: t(l.labelKey) }))}
          />
        ) : (
          <Select
            label={t('topology.level')}
            value={level}
            onChange={(v) => setLevel(v as TierLevel)}
            options={LEVELS.map((l) => ({ value: l.value, label: t(l.labelKey) }))}
          />
        )}
        <Select
          label={t('topology.metric')}
          value={metric}
          onChange={(v) => setMetric(v as MetricName)}
          options={METRICS.map((m) => ({ value: m, label: t(`metric.${m}`) }))}
        />
        <Select
          label={t('topology.cluster')}
          value={cluster}
          onChange={(v) => choice.setCluster(v || 'all')}
          allLabel={t('filter.all')}
          options={clusters.map((c) => ({ value: c, label: c }))}
        />
        <Select
          label={t('topology.category')}
          value={category}
          onChange={(v) => setCategory(v as DestCategory | '')}
          allLabel={t('filter.all')}
          options={CATEGORY_ORDER.map((c) => ({ value: c, label: t(`category.${c}`) }))}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card className="min-w-0">
          {error ? (
            <div className="flex h-96 items-center justify-center text-sm text-muted">
              {t('common.error')}
            </div>
          ) : loading && !data ? (
            <div className="flex h-96 items-center justify-center text-sm text-muted">
              {t('common.loading')}
            </div>
          ) : topology ? (
            <div className="flex flex-col gap-3">
              {matrixMode === 'health' ? (
                <div
                  data-testid="matrix-health-legend"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted"
                  title={t('topology.healthLegendTitle', { warn: RETRANS_RATE_WARN, danger: RETRANS_RATE_DANGER, n: MIN_EVENTS })}
                >
                  <span className="font-medium">{t('graph.legendHealth')}</span>
                  {HEALTH_STATUSES.map((s) => (
                    <span key={s} className="flex items-center gap-1.5">
                      <span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS[s] }} />
                      {t(`graph.status.${s}`)}
                    </span>
                  ))}
                </div>
              ) : null}
              <AdjacencyMatrix
                topology={topology}
                metric={metric}
                level={level}
                onCellSelect={matrixMode === 'metric' ? selectPair : undefined}
                mode={matrixMode}
                flows={matrixMode === 'health' ? healthFlows : undefined}
                healthLevel={healthLevel}
              />
              {matrixMode === 'health' && healthTotal ? (
                <p data-testid="matrix-cut" className="text-xs text-muted">{t('topology.matrixCut', { n: healthFlows.length, total: healthTotal })}</p>
              ) : null}
            </div>
          ) : (
            <div className="flex h-96 items-center justify-center text-sm text-muted">
              {t('topology.empty')}
            </div>
          )}
        </Card>
        <Card className="min-w-0">
          {topology ? (
            <TopEdgesPanel topology={topology} metric={metric} onEdgeSelect={selectEdgeId} />
          ) : (
            <p className="text-sm text-muted">{t('common.loading')}</p>
          )}
        </Card>
      </div>

      {selectedEdge ? (
        // key: remount per edge, so that no state of the previous edge stays.
        <EdgeHopPanel
          key={selectedEdge.id}
          edge={selectedEdge}
          labelOf={labelOf}
          onClose={() => setSelectedEdge(null)}
        />
      ) : null}
    </div>
  );
}
