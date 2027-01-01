'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LAST_HOUR } from '@/lib/chat/page-analysis';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { usePolling } from '@/lib/use-polling';
import type { FlowEdge } from '@/lib/types';
import type { CategoryStreamPoint } from '@/lib/analytics/cost';
import { clusterQuery } from '@/lib/analytics/filters';
import { flowAggregates } from '@/lib/flow-aggregates';
import { CATEGORY_ORDER } from '@/lib/chart-tokens';
import { clockTime, formatBytes } from '@/lib/format';
import FlowTable from '@/components/FlowTable';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import Widget from '@/components/analytics/Widget';
import Toplist from '@/components/analytics/Toplist';
import CategoryDonut from '@/components/charts/CategoryDonut';
import StreamGraph from '@/components/charts/StreamGraph';
import { LensState } from '@/app/insights/tabs/shared';
import { Card, PrimaryButton, SecondaryButton, Select, TextInput } from '@/components/ui/Controls';

/** n most-recent 5-minute grid buckets, newest first (mirrors collector formula). */
function recentBuckets(n: number): string[] {
  const t = Date.now();
  return Array.from({ length: n }, (_, i) =>
    new Date(Math.floor(t / 300000) * 300000 - i * 300000).toISOString().replace(/\.\d+Z/, 'Z'),
  );
}

const LIMITS = ['50', '100', '200', '500'];

export default function FlowsPage() {
  // useSearchParams requires a Suspense boundary during prerender.
  return (
    <Suspense fallback={null}>
      <FlowsContent />
    </Suspense>
  );
}

function FlowsContent() {
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  // ?ns=&pod= is the pod-mode deep link (search results).
  const linkNs = searchParams.get('ns') ?? '';
  const linkPod = searchParams.get('pod') ?? '';
  // The 12 most-recent 5-min buckets, refreshed so the list tracks the current grid.
  // Start empty so SSR and the first client render agree (recentBuckets() reads
  // the clock and the time zone, which differ between server and client and
  // would trip a hydration mismatch); populated client-side on mount below.
  const [buckets, setBuckets] = useState<string[]>([]);
  // '' = follow the latest complete bucket (the newest one is usually still being written);
  // a concrete value = explicit user pick, which is kept as-is.
  const [bucket, setBucket] = useState('');
  const [monitor, setMonitor] = useState('');
  const [ns, setNs] = useState(linkNs);
  const [pod, setPod] = useState(linkPod);
  const [applied, setApplied] = useState({ ns: linkNs, pod: linkPod });
  const [limit, setLimit] = useState('200');
  const { cluster, setCluster, ready } = useClusterChoice();

  // The link can change while the page is open.
  useEffect(() => {
    if (!linkNs || !linkPod) return;
    setNs(linkNs);
    setPod(linkPod);
    setApplied({ ns: linkNs, pod: linkPod });
  }, [linkNs, linkPod]);

  // A filter chosen by hand replaces the linked one, so that opening the same link applies it again.
  const applyByHand = (next: { ns: string; pod: string }) => {
    setApplied(next);
    if (linkNs || linkPod) router.replace('/flows', { scroll: false });
  };

  useEffect(() => {
    setBuckets(recentBuckets(12)); // client-only initial fill (avoids SSR hydration mismatch)
    const id = setInterval(() => {
      setBuckets((prev) => {
        const next = recentBuckets(12);
        return next[0] === prev[0] ? prev : next;
      });
    }, 30000);
    return () => clearInterval(id);
  }, []);

  const effectiveBucket = bucket || buckets[1];

  const url = useMemo(() => {
    if (!ready) return null;
    const p = new URLSearchParams({ limit });
    if (applied.ns && applied.pod) {
      p.set('ns', applied.ns);
      p.set('pod', applied.pod);
    } else {
      p.set('bucket', effectiveBucket);
      if (monitor) p.set('monitor', monitor);
    }
    return `/api/flows?${p.toString()}${clusterQuery(cluster)}`;
  }, [effectiveBucket, monitor, applied, limit, cluster, ready]);

  const { data, error, loading } = usePolling<{ flows: FlowEdge[]; total?: number }>(url);
  const answered = useMemo(() => (data ? { flows: data.flows ?? [], total: data.total } : null), [data]);
  // Following the latest bucket changes the url every 5 minutes. The rows of the last answer
  // stay until the next one, so that an open detail and the chosen sort survive; a changed
  // filter is another request and never shows them.
  const request = JSON.stringify([bucket, monitor, applied.ns, applied.pod, limit, cluster]);
  const [held, setHeld] = useState<{ request: string; rows: { flows: FlowEdge[]; total?: number } | null }>({ request, rows: null });
  if (held.request !== request || (answered && held.rows !== answered)) {
    setHeld({ request, rows: answered });
  }
  const rows = answered ?? (held.request === request ? held.rows : null);
  const flows = useMemo(() => rows?.flows ?? [], [rows]);
  // Until a new request answers, "no flows" is not known yet.
  const pending = loading && !rows;

  // Superset of every monitor seen across fetches, so applying a monitor
  // filter (which narrows the fetched rows) never removes the other options.
  const [monitors, setMonitors] = useState<string[]>([]);
  useEffect(() => {
    if (!data?.flows?.length) return;
    setMonitors((prev) => {
      const merged = new Set(prev);
      for (const f of data.flows) merged.add(f.monitor);
      return merged.size === prev.length ? prev : [...merged].sort();
    });
  }, [data]);

  // Keep an explicitly selected bucket selectable even after it ages out of the list.
  const bucketOptions = useMemo(() => {
    const list = bucket && !buckets.includes(bucket) ? [...buckets, bucket] : buckets;
    return list.map((b) => ({ value: b, label: clockTime(b) }));
  }, [buckets, bucket]);

  const podMode = !!(applied.ns && applied.pod);

  // Aggregate strip inputs: pure client-side rollups over the CURRENT result
  // set (top talkers + category mix), plus the server-cached cost-lens stream
  // for the window-wide activity chart.
  const aggregates = useMemo(() => flowAggregates(flows), [flows]);
  const activity = usePolling<{ stream: CategoryStreamPoint[] }>(ready ? `/api/analytics/cost?buckets=12${clusterQuery(cluster)}` : null);
  const stream = useMemo(() => activity.data?.stream ?? [], [activity.data]);
  const streamKeys = useMemo(
    () => CATEGORY_ORDER.filter((c) => stream.some((p) => (p.values[c] ?? 0) > 0)),
    [stream],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        page="flows"
        title={t('nav.flows')}
        actions={podMode
          ? <AnalyzeButton topic="flowsPod" params={{ name: `${applied.ns}/${applied.pod}` }} focus={[`${applied.ns}/${applied.pod}`]} view={LAST_HOUR} />
          : <AnalyzeButton topic="flows" view={LAST_HOUR} />}
      />

      <Card>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            applyByHand({ ns: ns.trim(), pod: pod.trim() });
          }}
        >
          <Select
            label={t('flows.bucket')}
            value={bucket}
            onChange={setBucket}
            allLabel={t('flows.latestBucket', { time: clockTime(buckets[1]) })}
            options={bucketOptions}
          />
          <ClusterSelect
            value={cluster}
            onChange={(v) => {
              setCluster(v);
              // Its monitors are other ones.
              setMonitor('');
              setMonitors([]);
            }}
          />
          <Select
            label={t('flows.monitor')}
            value={monitor}
            onChange={setMonitor}
            allLabel={t('filter.all')}
            options={monitors.map((m) => ({ value: m, label: m }))}
          />
          <TextInput label={t('flows.namespace')} value={ns} onChange={setNs} placeholder="default" />
          <TextInput label={t('flows.pod')} value={pod} onChange={setPod} placeholder="my-pod-abc" />
          <Select
            label={t('flows.limit')}
            value={limit}
            onChange={setLimit}
            options={LIMITS.map((l) => ({ value: l, label: l }))}
          />
          <PrimaryButton type="submit">{t('filter.apply')}</PrimaryButton>
          {podMode ? (
            <SecondaryButton
              onClick={() => {
                setNs('');
                setPod('');
                applyByHand({ ns: '', pod: '' });
              }}
            >
              {t('filter.clear')}
            </SecondaryButton>
          ) : null}
        </form>
        {podMode ? (
          <p className="mt-2 text-xs text-muted [overflow-wrap:anywhere]">
            {t('flows.podModeHint', { ns: applied.ns, pod: applied.pod })}
          </p>
        ) : null}
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Widget title={t('flows.topTalkers')} testId="widget-flows-top-talkers">
          <LensState loading={pending} error={error}>
            <Toplist
              rows={aggregates.topTalkers}
              valueFormatter={formatBytes}
              testId="toplist-flows-talkers"
            />
          </LensState>
        </Widget>
        <Widget title={t('flows.categoryMix')} testId="widget-flows-category-mix">
          <LensState loading={pending} error={error}>
            <CategoryDonut values={aggregates.byCategory} valueFormatter={formatBytes} />
          </LensState>
        </Widget>
        <Widget title={t('flows.activity')} testId="widget-flows-activity">
          <LensState loading={activity.loading && !activity.data} error={activity.error}>
            <StreamGraph data={stream} keys={streamKeys} valueFormatter={formatBytes} height={192} />
          </LensState>
        </Widget>
      </div>

      <Card
        title={t('flows.tableTitle')}
        action={
          <span className="shrink-0 text-xs text-muted">
            {pending ? t('common.loading')
              : rows?.total ? t('flows.countOf', { n: flows.length, total: rows.total })
              : t('flows.count', { n: flows.length })}
          </span>
        }
      >
        {/* The rows of the last answer stay below the message. */}
        {error && rows ? <p className="mb-2 text-sm text-muted">{t('common.error')}</p> : null}
        <LensState loading={pending} error={rows ? null : error}>
          <FlowTable flows={flows} />
        </LensState>
      </Card>
    </div>
  );
}
