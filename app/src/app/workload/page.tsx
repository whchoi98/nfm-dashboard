'use client';

// Workload Insights (/workload) — reproduces the AWS CloudWatch NFM console's
// "Workload insights" tab with OUR collected WI#latest snapshot: a flow-type
// (category) selector plus per-metric Top Contributors (ranked toplist + table).
// The snapshot is top-contributors only (no per-category timeseries), so the
// view is ranked lists — faithful to the console's core content.
import { useMemo, useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import type { WiResult } from '@/lib/types';
import { formatDateTime, formatMetricValue } from '@/lib/format';
import { contributorLabel, contributorRows, presentCategories, remoteLabel, type WiContributor } from '@/lib/workload';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import Widget from '@/components/analytics/Widget';
import Toplist from '@/components/analytics/Toplist';
import { CategoryChip } from '@/components/FlowTable';
import { SortableHeader } from '@/components/SortableHeader';
import { ShowMore, useFirstRows } from '@/components/ShowMore';
import { Card, Select, TextInput } from '@/components/ui/Controls';
import AllClustersNote from '@/components/AllClustersNote';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import PageHeader from '@/components/PageHeader';
import { LensState } from '@/app/insights/tabs/shared';

// WI metrics present in the snapshot (the collector does not query RTT).
const METRICS = ['DATA_TRANSFERRED', 'RETRANSMISSIONS', 'TIMEOUTS'] as const;
type WiMetric = (typeof METRICS)[number];

const TOPLIST_N = 8;

const tdCls = 'py-2 pr-3 text-secondary';
// The cells use `||` for their dash: the snapshot has empty texts as well as missing ones.

// Sort on the RAW fields (e.g. `r.value`), never the `formatMetricValue` display
// text.
const CONTRIBUTOR_COLUMNS: SortColumn<WiContributor>[] = [
  { key: 'category', type: 'string', accessor: (r) => r.category },
  { key: 'localSubnetId', type: 'string', accessor: (r) => r.localSubnetId },
  { key: 'localAz', type: 'string', accessor: (r) => r.localAz },
  { key: 'localVpcId', type: 'string', accessor: (r) => r.localVpcId },
  { key: 'accountId', type: 'string', accessor: (r) => r.accountId },
  { key: 'remoteIdentifier', type: 'string', accessor: (r) => remoteLabel(r.remoteIdentifier) },
  { key: 'value', type: 'number', accessor: (r) => r.value },
];

/** One metric section: ranked toplist + the full Top Contributors table. */
function MetricSection({
  metric,
  results,
  category,
}: {
  metric: WiMetric;
  results: WiResult[];
  category: string; // '' = all categories
}) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState('');
  const all = category === '';

  const rows = useMemo(() => contributorRows(results, metric, category), [results, metric, category]);
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.localSubnetId, r.localAz, r.localVpcId, r.accountId, r.remoteIdentifier, r.category]
        .some((v) => v?.toLowerCase().includes(q)),
    );
  }, [rows, filter]);

  // Sort is applied AFTER the text filter, so the two features compose.
  // Default sort = value desc (unchanged first render vs. contributorRows' own pre-sort).
  const { sorted, sort, onSort } = useSortableRows(filtered, CONTRIBUTOR_COLUMNS, {
    key: 'value',
    dir: 'desc',
  });

  const { rows: shown, more } = useFirstRows(sorted);

  // Stable React keys per row: identity fields only (never the post-sort index,
  // which would remount every row on each sort toggle). All WiRow fields are
  // optional, so duplicates of the same identity tuple get a deterministic
  // ordinal from the ORIGINAL unsorted `rows` order — stable across sorting,
  // since sorting reorders `filtered`/`sorted` but never `rows` itself.
  const rowKeys = useMemo(() => {
    const keys = new Map<WiContributor, string>();
    const seen = new Map<string, number>();
    for (const r of rows) {
      const base = `${r.category}-${contributorLabel(r)}-${r.remoteIdentifier ?? r.localSubnetId ?? ''}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      keys.set(r, n === 0 ? base : `${base}-${n}`);
    }
    return keys;
  }, [rows]);

  // contributorRows is already sorted desc — the Toplist contract requires it.
  const top = useMemo(
    () =>
      rows.slice(0, TOPLIST_N).map((r) => ({
        label: contributorLabel(r),
        value: r.value ?? 0,
        // Many rows have the same subnet: the other side and the category tell them apart.
        sub: [r.localSubnetId ? remoteLabel(r.remoteIdentifier) : null, all ? t(`category.${r.category}`) : null].filter(Boolean).join(', ') || undefined,
      })),
    [rows, all, t],
  );

  return (
    // One below the other: beside the ranking the table has no room for its value column.
    <section className="flex flex-col gap-4">
      <Widget title={t(`metric.${metric}`)} testId={`workload-widget-${metric}`}>
        <Toplist
          rows={top}
          valueFormatter={(v) => formatMetricValue(metric, v)}
          testId={`workload-metric-${metric}`}
          subFit="below"
        />
      </Widget>

      <Card
        title={t('workload.contributors')}
        action={
          <span className="shrink-0 text-xs text-muted">
            {t('workload.count', { n: filtered.length })}
          </span>
        }
        testId={`workload-contributors-${metric}`}
      >
        <LensState loading={false} error={null} empty={rows.length === 0} emptyLabel={t('workload.empty')}>
          <div className="mb-3 flex">
            <TextInput
              label={t('workload.filter')}
              value={filter}
              onChange={setFilter}
              placeholder="subnet-…"
            />
          </div>
          <div className="ui-long-table">
            <div>
            <table className="ui-table-dense w-full border-collapse whitespace-nowrap">
              <thead>
                <tr className="text-left">
                  {all ? (
                    <SortableHeader label={t('workload.colCategory')} columnKey="category" sort={sort} onSort={onSort} className="pr-3" />
                  ) : null}
                  <SortableHeader label={t('workload.colSubnet')} columnKey="localSubnetId" sort={sort} onSort={onSort} className="pr-3" />
                  <SortableHeader label={t('workload.colAz')} columnKey="localAz" sort={sort} onSort={onSort} className="pr-3" />
                  <SortableHeader label={t('workload.colVpc')} columnKey="localVpcId" sort={sort} onSort={onSort} className="pr-3" />
                  <SortableHeader label={t('workload.colAccount')} columnKey="accountId" sort={sort} onSort={onSort} className="pr-3" />
                  <SortableHeader label={t('workload.colRemote')} columnKey="remoteIdentifier" sort={sort} onSort={onSort} className="pr-3" />
                  <SortableHeader label={t('workload.colValue')} columnKey="value" sort={sort} onSort={onSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={rowKeys.get(r)}>
                    {all ? (
                      <td className="py-2 pr-3"><CategoryChip category={r.category} /></td>
                    ) : null}
                    <td className="py-2 pr-3 font-medium">{r.localSubnetId || '—'}</td>
                    <td className={tdCls}>{r.localAz || '—'}</td>
                    <td className={tdCls}>{r.localVpcId || '—'}</td>
                    <td className={`${tdCls} tabular-nums`}>{r.accountId || '—'}</td>
                    <td className={`${tdCls} max-w-56 truncate`} title={r.remoteIdentifier}>{remoteLabel(r.remoteIdentifier) ?? '—'}</td>
                    <td className="py-2 text-right font-semibold tabular-nums">
                      {r.value != null ? formatMetricValue(metric, r.value) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          <ShowMore {...more} />
        </LensState>
      </Card>
    </section>
  );
}

export default function WorkloadPage() {
  const { t, lang } = useLanguage();
  const { data, error, loading } = usePolling<{ rows: WiResult[]; cycleTs?: string }>('/api/workload');
  const results = useMemo(() => data?.rows ?? [], [data]);
  const [category, setCategory] = useState('');

  // Only categories PRESENT in the snapshot are offered; a previously selected
  // category that ages out of the data stays selectable (flows-page pattern).
  const categories = useMemo(() => {
    const cats = presentCategories(results);
    return category && !cats.includes(category) ? [...cats, category] : cats;
  }, [results, category]);

  const asOf = data?.cycleTs ? formatDateTime(data.cycleTs, lang) : null;

  return (
    <div data-testid="workload-page" className="flex flex-col gap-4">
      <PageHeader
        page="workload"
        title={t('workload.title')}
        actions={(
          <>
            {asOf ? <span className="text-xs text-muted">{t('workload.asOf', { time: asOf })}</span> : null}
            <AnalyzeButton topic="workload" view={{ category: category || 'all' }} />
          </>
        )}
      />
      <AllClustersNote />

      {error || results.length === 0 ? (
        <Card>
          <LensState loading={loading && !data} error={error} empty emptyLabel={t('workload.emptyHint')}>{null}</LensState>
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex">
              <Select
                label={t('filter.category')}
                value={category}
                onChange={setCategory}
                allLabel={t('filter.all')}
                options={categories.map((c) => ({ value: c, label: t(`category.${c}`) }))}
              />
            </div>
          </Card>

          {METRICS.map((m) => (
            <MetricSection key={m} metric={m} results={results} category={category} />
          ))}
        </>
      )}
    </div>
  );
}
