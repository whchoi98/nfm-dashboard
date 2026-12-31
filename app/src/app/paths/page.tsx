'use client';

// /paths — hop-path stepper (HopPath) for the edge chosen via the pod-pair
// picker or the ?edge= query. With nothing selected, a default grid offers
// starting points: top topology edges ("popular paths"), this session's
// recent lookups, the overall RTT distribution and the hop-type composition.
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { History, Route } from 'lucide-react';
import { LAST_HOUR } from '@/lib/chat/page-analysis';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import type { FlowEdge, TopologySnapshot } from '@/lib/types';
import type { RttBin } from '@/lib/analytics/latency';
import type { HopCount } from '@/lib/analytics/dependencies';
import { formatCount } from '@/lib/format';
import {
  pushRecent,
  readRecentPaths,
  saveRecentPaths,
  type RecentPath,
} from '@/lib/recent-paths';
import HopPath from '@/components/HopPath';
import TopEdgesPanel from '@/components/topology/TopEdgesPanel';
import Distribution from '@/components/charts/Distribution';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import { Card, Select } from '@/components/ui/Controls';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { LensState } from '@/app/insights/tabs/shared';

// Mounted only when an edge is chosen, so the poll only runs with a real hash.
function PathResult({ edgeId }: { edgeId: string }) {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<{ series: FlowEdge[]; latest: FlowEdge | null }>(
    `/api/paths?edge=${encodeURIComponent(edgeId)}`,
  );
  return (
    <Card>
      <LensState loading={loading && !data} error={error} empty={!data?.latest} emptyLabel={t('paths.noData')}>
        {data?.latest ? <HopPath edge={data.latest} /> : null}
      </LensState>
    </Card>
  );
}

// Ambient lenses below are mounted ONLY in the unselected state (same
// conditional-mount pattern as PathResult), so their polls stop as soon as an
// edge is chosen.

// Overall RTT histogram. NFM reports ROUND_TRIP_TIME for few flows, so an
// empty distribution is the normal case — show a friendly note, not a chart.
function RttDistributionPanel() {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<{ distribution: RttBin[] }>(
    '/api/analytics/latency',
    60000,
  );
  const bins = data?.distribution ?? [];
  return (
    <Card title={t('paths.rttTitle')} testId="paths-rtt-dist">
      <LensState loading={loading && !data} error={error} empty={bins.length === 0} emptyLabel={t('paths.rttEmpty')}>
        <Distribution bins={bins} unit="µs" height={200} />
      </LensState>
    </Card>
  );
}

// Hop-type composition: how often each hop type appears across observed paths.
function HopCompositionPanel() {
  const { t } = useLanguage();
  const { data, error, loading } = usePolling<{ hops: HopCount[] }>(
    '/api/analytics/dependencies',
    60000,
  );
  // Toplist contract: rows pre-sorted desc by value (flow count per hop type).
  const rows: ToplistRow[] = useMemo(
    () =>
      [...(data?.hops ?? [])]
        .sort((a, b) => b.count - a.count)
        .map((h) => ({ label: h.type, value: h.count })),
    [data],
  );
  return (
    <Card title={t('paths.hopsTitle')} testId="paths-hops">
      <LensState loading={loading && !data} error={error} empty={rows.length === 0} emptyLabel={t('paths.hopsEmpty')}>
        <Toplist
          rows={rows}
          valueFormatter={formatCount}
          testId="paths-hops-list"
          sortable
          valueHeader={t('common.count')}
        />
      </LensState>
    </Card>
  );
}

function PathsContent() {
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  const edgeFromQuery = searchParams.get('edge') ?? '';

  const { data: topo, error: topoError } = usePolling<TopologySnapshot>('/api/topology', 120000);
  const [podA, setPodA] = useState('');
  const [edgeId, setEdgeId] = useState(edgeFromQuery);
  // Recent lookups live in sessionStorage; hydrate after mount (SSR-safe).
  const [recent, setRecent] = useState<RecentPath[]>([]);
  useEffect(() => {
    setRecent(readRecentPaths());
  }, []);

  // Keep local state in sync when the user lands with (or navigates to) ?edge=
  useEffect(() => {
    if (edgeFromQuery) setEdgeId(edgeFromQuery);
  }, [edgeFromQuery]);

  const pods = useMemo(
    () =>
      (topo?.nodes ?? [])
        .filter((n) => n.kind === 'pod')
        .sort((a, b) => a.label.localeCompare(b.label)),
    [topo],
  );
  const nodeById = useMemo(() => new Map((topo?.nodes ?? []).map((n) => [n.id, n])), [topo]);

  // Peers reachable from pod A: every edge touching it, labeled by the far end.
  const peerEdges = useMemo(() => {
    if (!podA) return [];
    return (topo?.edges ?? [])
      .filter((e) => e.source === podA || e.target === podA)
      .map((e) => {
        const otherId = e.source === podA ? e.target : e.source;
        const other = nodeById.get(otherId);
        return {
          edgeId: e.id,
          label: `${other?.label ?? otherId}${e.targetPort != null ? ` :${e.targetPort}` : ''}`,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [topo, podA, nodeById]);

  // Human label for an edge id, from the topology nodes (fallback: id prefix).
  const edgeLabel = (id: string): string => {
    const e = (topo?.edges ?? []).find((x) => x.id === id);
    if (!e) return `${id.slice(0, 12)}…`;
    const src = nodeById.get(e.source)?.label ?? e.source;
    const dst = nodeById.get(e.target)?.label ?? e.target;
    return `${src} → ${dst}${e.targetPort != null ? ` :${e.targetPort}` : ''}`;
  };

  // The ends of the chosen connection, as far as the topology still has it.
  const chosen = (topo?.edges ?? []).find((x) => x.id === edgeId);
  const ends = chosen && [chosen.source, chosen.target].map((id) => {
    const node = nodeById.get(id);
    return node?.namespace ? `${node.namespace}/${node.label}` : node?.label ?? id;
  });

  const selectEdge = (id: string) => {
    setEdgeId(id);
    if (id) {
      // Record the lookup: dedupe by edgeId, newest-first, capped (see lib).
      setRecent((prev) => {
        const next = pushRecent(prev, { edgeId: id, label: edgeLabel(id), ts: Date.now() });
        saveRecentPaths(next);
        return next;
      });
    }
    router.replace(id ? `/paths?edge=${encodeURIComponent(id)}` : '/paths');
  };

  // Relative timestamp for the recent-lookups list (session-scoped, so short).
  const relTime = (ts: number): string => {
    const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (mins < 1) return t('paths.timeJustNow');
    if (mins < 60) return t('paths.timeMinAgo', { min: mins });
    return t('paths.timeHourAgo', { h: Math.floor(mins / 60) });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        page="paths"
        title={t('nav.paths')}
        actions={ends
          ? <AnalyzeButton topic="pathsEdge" params={{ name: ends[0], other: ends[1] }} focus={ends} view={LAST_HOUR} />
          : <AnalyzeButton topic="paths" view={LAST_HOUR} />}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label={t('paths.podA')}
            value={podA}
            onChange={setPodA}
            allLabel={t('paths.selectPod')}
            options={pods.map((p) => ({
              value: p.id,
              label: p.namespace ? `${p.namespace}/${p.label}` : p.label,
            }))}
          />
          <Select
            label={t('paths.podB')}
            value={peerEdges.some((p) => p.edgeId === edgeId) ? edgeId : ''}
            onChange={selectEdge}
            allLabel={t('paths.selectPeer')}
            options={peerEdges.map((p) => ({ value: p.edgeId, label: p.label }))}
          />
          {edgeId ? (
            <span className="flex h-9 items-center gap-1.5 text-xs text-muted" title={edgeId}>
              <Route size={14} strokeWidth={1.5} aria-hidden />
              {t('paths.edge')}: {edgeId.slice(0, 12)}…
            </span>
          ) : null}
        </div>
      </Card>

      {edgeId ? (
        <PathResult edgeId={edgeId} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card testId="paths-top">
            <p className="mb-4 text-sm text-muted">{t('paths.pickHint')}</p>
            <LensState loading={!topo && !topoError} error={topo ? null : topoError}>
              {topo ? <TopEdgesPanel topology={topo} metric="DATA_TRANSFERRED" onEdgeSelect={selectEdge} /> : null}
            </LensState>
          </Card>

          <Card title={t('paths.recentTitle')} testId="paths-recent">
            {recent.length === 0 ? (
              <p className="text-sm text-muted">{t('paths.recentEmpty')}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {recent.map((r) => (
                  <li key={r.edgeId}>
                    <button
                      type="button"
                      onClick={() => selectEdge(r.edgeId)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                    >
                      <History size={14} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
                      <span
                        className="min-w-0 flex-1 truncate font-medium text-ink dark:text-white"
                        title={r.label}
                      >
                        {r.label}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">
                        {relTime(r.ts)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <RttDistributionPanel />
          <HopCompositionPanel />
        </div>
      )}
    </div>
  );
}

export default function PathsPage() {
  // useSearchParams requires a Suspense boundary during prerender.
  return (
    <Suspense fallback={null}>
      <PathsContent />
    </Suspense>
  );
}
