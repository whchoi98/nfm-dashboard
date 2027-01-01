'use client';

// /history — Athena-backed query over the S3/Parquet flow archive
// (nfm_dashboard.flows_archive). Unlike every other page (which reads the
// live 7-day DynamoDB hot path), this covers arbitrary date ranges — up to
// the archive's start (~2 years of retention). Athena queries are async and
// billed per byte scanned, so this is strictly on-demand: nothing fires until
// the user clicks "Run query" (no polling, no query-on-keystroke).
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { closedDays } from '@/lib/report/period';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { Card, PrimaryButton, Select, TextInput } from '@/components/ui/Controls';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import Widget from '@/components/analytics/Widget';
import { SortableHeader } from '@/components/SortableHeader';
import type { SortState } from '@/lib/use-sortable';
import { sortRowsByColumn, toggleColumnSort } from './history-sort';
import { formatBytes } from '@/lib/format';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import type { MetricName } from '@/lib/types';

// No initial sort column: Athena already orders results (`bucket DESC` — see
// buildHistorySql), so rows pass through unmodified until the user clicks a
// header (mirrors the Task-2 reliability-breaches fix: keep the server order
// until the user opts into a client sort).
const NO_SORT: SortState = { key: null, dir: 'desc' };

// Local mirror of the /api/history success shape (app/src/lib/athena.ts
// HistoryQueryResult) — kept independent so this client page never imports
// the server-only athena.ts module (it pulls in @aws-sdk/client-athena).
interface HistoryResult {
  columns: string[];
  rows: string[][];
  scannedBytes: number;
  queryId: string;
}

/** Inputs that /api/history checks; each has its sentence. */
const REFUSED = ['date', 'monitor', 'namespace', 'metric', 'cluster'] as const;

const METRICS: MetricName[] = ['DATA_TRANSFERRED', 'RETRANSMISSIONS', 'TIMEOUTS', 'ROUND_TRIP_TIME'];

const dateLabelCls = 'flex max-w-full flex-col gap-1 text-xs font-medium text-muted';
const dateFieldCls =
  'h-9 max-w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink outline-none focus:border-chartViolet dark:border-white/15 dark:bg-ink dark:text-white dark:[color-scheme:dark]';

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const isDay = (text: string | null | undefined): text is string => /^\d{4}-\d{2}-\d{2}$/.test(text ?? '');

export default function HistoryPage() {
  return <Suspense><History /></Suspense>; // for useSearchParams
}

function History() {
  const { t } = useLanguage();
  const link = useSearchParams();
  // Start empty so SSR and the first client render agree (isoDaysAgo() reads
  // Date.now(), which differs between the static prerender and the client and
  // would trip a hydration mismatch — React #418); populated on mount below.
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [monitor, setMonitor] = useState('');
  const [namespace, setNamespace] = useState('');
  const [metric, setMetric] = useState('');
  const { cluster, setCluster } = useClusterChoice();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [queriedRange, setQueriedRange] = useState<{ from: string; to: string } | null>(null);
  const [sort, setSort] = useState<SortState>(NO_SORT);

  // Values and not the link itself: it also changes when a cluster is chosen, and then what was typed stays.
  const [firstDay, lastDay, linkedNamespace] = ['from', 'to', 'namespace'].map((name) => link?.get(name) ?? null);
  useEffect(() => {
    // Client-only initial fill (avoids SSR hydration mismatch): the days of a link, such as from an
    // action item of a report, or the last seven days.
    const linked = isDay(firstDay) && isDay(lastDay);
    setFrom(linked ? firstDay : isoDaysAgo(7));
    setTo(linked ? lastDay : isoDaysAgo(0));
    setNamespace(linkedNamespace ?? '');
  }, [firstDay, lastDay, linkedNamespace]);

  const run = async () => {
    if (!from || !to || from > to) {
      setError(t('history.invalidRange'));
      setResult(null);
      setQueriedRange(null);
      setSort(NO_SORT);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ from, to });
      if (monitor.trim()) params.set('monitor', monitor.trim());
      if (namespace.trim()) params.set('namespace', namespace.trim());
      if (metric) params.set('metric', metric);
      if (cluster !== 'all') params.set('cluster', cluster);
      const res = await fetch(`/api/history?${params.toString()}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        // A 400 says which input was refused; everything else is a failure of the server.
        const refused = REFUSED.find((code) => res.status === 400 && body?.code === code);
        setError(t(refused ? `history.invalid.${refused}` : 'common.error'));
        setResult(null);
        setQueriedRange(null);
        setSort(NO_SORT);
        return;
      }
      setResult(body as HistoryResult);
      setQueriedRange({ from, to });
      // New result set (possibly a different column shape) — drop any
      // sort from the previous query rather than carrying a stale index.
      setSort(NO_SORT);
    } catch {
      setError(t('common.error'));
      setResult(null);
      setQueriedRange(null);
      setSort(NO_SORT);
    } finally {
      setLoading(false);
    }
  };

  const sortedRows = useMemo(() => {
    if (!result || sort.key === null) return result?.rows ?? [];
    const colIndex = Number(sort.key);
    return sortRowsByColumn(result.rows, colIndex, sort.dir);
  }, [result, sort]);

  const handleSort = (key: string) => setSort((prev) => toggleColumnSort(prev, key));

  // The chat adds up whole days, like a report. Until the dates are filled in there are none.
  const closed = closedDays(from, to, Date.now());

  return (
    <div data-testid="history-page" className="flex flex-col gap-4">
      <PageHeader
        page="history"
        title={t('history.title')}
        actions={(
          <AnalyzeButton
            topic="history"
            report={closed ? {
              type: 'custom', ...closed, cluster: cluster === 'all' ? undefined : cluster, ns: namespace.trim() || undefined,
            } : undefined}
            unavailable={closed ? undefined : t('analyze.unavailable.history')}
          />
        )}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <label className={dateLabelCls}>
            {t('history.from')}
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              data-testid="history-from"
              className={dateFieldCls}
            />
          </label>
          <label className={dateLabelCls}>
            {t('history.to')}
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              data-testid="history-to"
              className={dateFieldCls}
            />
          </label>
          <ClusterSelect value={cluster} onChange={setCluster} />
          <TextInput label={t('history.monitor')} value={monitor} onChange={setMonitor} />
          <TextInput label={t('history.namespace')} value={namespace} onChange={setNamespace} />
          <Select
            label={t('history.metric')}
            value={metric}
            onChange={setMetric}
            allLabel={t('filter.all')}
            options={METRICS.map((m) => ({ value: m, label: t(`metric.${m}`) }))}
          />
          <PrimaryButton onClick={run} busy={loading} testId="history-run">
            {loading ? t('history.loading') : t('history.run')}
          </PrimaryButton>
        </div>
        <p className="mt-3 text-xs text-muted">{t('history.hint')}</p>
      </Card>

      <Widget title={t('history.results')} testId="history-results">
        {error ? (
          <p role="alert" className="flex h-32 items-center justify-center gap-2 text-sm text-secondary">
            <TriangleAlert size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
            {error}
          </p>
        ) : loading ? (
          <div role="status" className="flex h-32 flex-col justify-center gap-2.5">
            <div className="ui-skeleton h-3 w-2/5" aria-hidden />
            <div className="ui-skeleton h-3 w-full" aria-hidden />
            <div className="ui-skeleton h-3 w-4/5" aria-hidden />
            <span className="sr-only">{t('history.loading')}</span>
          </div>
        ) : !queriedRange || !result ? (
          <p className="ui-empty flex h-32 items-center justify-center px-4 text-center text-sm text-muted">
            {t('history.prompt')}
          </p>
        ) : result.rows.length === 0 ? (
          <p className="ui-empty flex h-32 items-center justify-center px-4 text-center text-sm text-muted">
            {t('history.empty')}
          </p>
        ) : (
          <>
            <p className="mb-3 text-xs text-muted">
              {t('history.rowsCount', { n: result.rows.length, bytes: formatBytes(result.scannedBytes) })}
              {', '}
              {t('common.range', { from: queriedRange.from, to: queriedRange.to })}
            </p>
            <div className="overflow-x-auto">
              <table className="ui-table-dense w-full min-w-max border-collapse whitespace-nowrap">
                <thead>
                  <tr className="text-left">
                    {result.columns.map((c, i) => (
                      <SortableHeader
                        key={c}
                        label={c}
                        columnKey={String(i)}
                        sort={sort}
                        onSort={handleSort}
                        className="pr-3"
                      />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j} className="max-w-72 truncate py-2 pr-3" title={cell}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Widget>
    </div>
  );
}
