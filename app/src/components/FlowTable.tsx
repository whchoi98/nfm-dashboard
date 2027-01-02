'use client';

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, Download, X } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { EndpointInfo, FlowEdge } from '@/lib/types';
import { CATEGORY_COLORS, type DestCategory } from '@/lib/chart-tokens';
import { withCluster } from '@/lib/cluster-name';
import { componentName, componentTypeText } from '@/lib/component-name';
import { formatDateTime, formatMetricValue } from '@/lib/format';
import { downloadText, toCsv } from '@/lib/csv';
import { useSortableRows, type SortColumn } from '@/lib/use-sortable';
import { SortableHeader } from '@/components/SortableHeader';
import { ShowMore, useFirstRows } from '@/components/ShowMore';

export function endpointLabel(e: EndpointInfo): string {
  if (e.podName) return withCluster(e.podNamespace ? `${e.podNamespace}/${e.podName}` : e.podName, e.cluster);
  // The collector stores a missing name as an empty text.
  if (e.serviceName) return withCluster(e.serviceName, e.cluster);
  return e.instanceId || e.ip || '—';
}

// Sort on the RAW field (e.g. `f.value`, `f.targetPort`), never the formatted
// display text (`formatMetricValue`, translated metric label, etc).
const FLOW_COLUMNS: SortColumn<FlowEdge>[] = [
  { key: 'colA', type: 'string', accessor: (f) => endpointLabel(f.a) },
  { key: 'colB', type: 'string', accessor: (f) => endpointLabel(f.b) },
  { key: 'category', type: 'string', accessor: (f) => f.category },
  { key: 'metric', type: 'string', accessor: (f) => f.metric },
  { key: 'port', type: 'number', accessor: (f) => f.targetPort },
  { key: 'value', type: 'number', accessor: (f) => f.value },
];

/** A category as a colored dot and its name, in the size of the text around it. */
export function CategoryChip({ category }: { category: string }) {
  const { t } = useLanguage();
  const color = CATEGORY_COLORS[category as DestCategory];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-secondary">
      {color ? (
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      ) : null}
      {t(`category.${category}`)}
    </span>
  );
}

function Field({ label, value }: { label: string; value?: string | number }) {
  if (value == null || value === '') return null;
  return (
    <div className="flex justify-between gap-3 text-xs">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="break-all text-right font-medium text-ink dark:text-white">{value}</span>
    </div>
  );
}

function EndpointDetail({ title, e }: { title: string; e: EndpointInfo }) {
  const { t } = useLanguage();
  return (
    <div className="ui-hairline rounded-card p-4">
      <p className="mb-2 text-xs font-semibold text-muted">{title}</p>
      <div className="flex flex-col gap-1.5">
        <Field label={t('filter.cluster')} value={e.cluster} />
        <Field label={t('field.pod')} value={e.podName} />
        <Field label={t('field.namespace')} value={e.podNamespace} />
        <Field label={t('field.service')} value={e.serviceName} />
        <Field label={t('field.ip')} value={e.ip} />
        <Field label={t('field.instanceId')} value={e.instanceId} />
        <Field label={t('field.subnetId')} value={e.subnetId} />
        <Field label={t('field.az')} value={e.az} />
        <Field label={t('field.vpcId')} value={e.vpcId} />
        <Field label={t('field.region')} value={e.region} />
      </div>
    </div>
  );
}

/** Right-side drawer (desktop) / bottom sheet (mobile) with full flow detail. */
export function FlowDrawer({ flow, onClose }: { flow: FlowEdge; onClose: () => void }) {
  const { t, lang } = useLanguage();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={t('flow.drawerTitle')}>
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={onClose}
        className="absolute inset-0 bg-black/30"
      />
      <div className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-card bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:inset-y-0 md:left-auto md:right-0 md:h-full md:max-h-full md:w-[26rem] md:rounded-none md:pb-5 dark:bg-ink">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t('flow.drawerTitle')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="flex h-8 w-8 items-center justify-center rounded-card text-muted hover:bg-surface dark:hover:bg-white/10"
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
          <CategoryChip category={flow.category} />
          <span>{t(`metric.${flow.metric}`)}</span>
          {flow.targetPort != null ? <span className="tabular-nums">:{flow.targetPort}</span> : null}
        </div>
        <p className="mb-4 text-2xl font-semibold tracking-tight">
          {formatMetricValue(flow.metric, flow.value)}
        </p>
        <div className="mb-4 flex flex-col gap-1.5">
          <Field label={t('flow.bucket')} value={formatDateTime(flow.bucket, lang)} />
          <Field label={t('flow.monitor')} value={flow.monitor} />
          <Field label={t('flow.snat')} value={flow.snatIp} />
          <Field label={t('flow.dnat')} value={flow.dnatIp} />
        </div>
        <div className="flex flex-col gap-3">
          <EndpointDetail title={t('flow.endpointA')} e={flow.a} />
          <div className="flex justify-center text-muted">
            <ArrowDown size={16} strokeWidth={1.5} aria-hidden />
          </div>
          <EndpointDetail title={t('flow.endpointB')} e={flow.b} />
        </div>
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold text-muted">{t('flow.traversed')}</p>
          {flow.traversedConstructs?.length ? (
            <ol data-testid="flow-traversed" className="flex flex-col gap-1.5">
              {flow.traversedConstructs.map((c, i) => (
                <li
                  key={`${c.componentId ?? c.componentArn ?? i}`}
                  className="ui-hairline flex items-center gap-2 rounded-lg px-3 py-2 text-xs"
                >
                  <span title={c.componentType} className="shrink-0 text-muted">{componentTypeText(c.componentType, t)}</span>
                  <span title={c.componentArn} className="break-all font-medium">{componentName(c)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-muted">{t('flow.noTraversed')}</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Sortable flow table (desktop) with a card-list fallback on mobile, 50 flows at a time.
 *  Row click opens the built-in FlowDrawer unless `onSelect` is given, in
 *  which case the caller owns the selection UI (e.g. a HopPath panel). */
export default function FlowTable({
  flows,
  onSelect,
}: {
  flows: FlowEdge[];
  onSelect?: (f: FlowEdge) => void;
}) {
  const { t } = useLanguage();
  const [selected, setSelected] = useState<FlowEdge | null>(null);
  const select = (f: FlowEdge) => (onSelect ? onSelect(f) : setSelected(f));

  // Default sort = value desc (unchanged first render vs. the pre-Phase-15 table).
  const { sorted, sort, onSort } = useSortableRows(flows, FLOW_COLUMNS, { key: 'value', dir: 'desc' });
  const { rows, more } = useFirstRows(sorted);

  if (flows.length === 0) {
    return (
      <div data-testid="flow-table" className="ui-empty flex h-40 items-center justify-center text-sm text-muted">
        {t('table.empty')}
      </div>
    );
  }

  const rowKey = (f: FlowEdge, i: number) => `${f.edgeHash}-${f.metric}-${f.bucket}-${i}`;

  // Additive export of ALL rows in the current order, not only of those on the screen — see lib/csv.ts.
  const exportCsv = () =>
    downloadText(
      `nfm-flows-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        sorted.map((f) => ({
          category: f.category,
          metric: f.metric,
          local: endpointLabel(f.a),
          remote: endpointLabel(f.b),
          value: f.value,
          port: f.targetPort ?? null,
        })),
      ),
    );

  return (
    <div data-testid="flow-table">
      <div className="mb-2 flex justify-end">
        <button
          type="button"
          onClick={exportCsv}
          data-testid="flow-export-csv"
          className="inline-flex items-center gap-1 rounded-md bg-ink/[.06] px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-ink/10 hover:text-ink dark:bg-white/10 dark:hover:bg-white/20 dark:hover:text-white"
        >
          <Download size={12} strokeWidth={1.5} aria-hidden />
          {t('flows.exportCsv')}
        </button>
      </div>
      {/* Desktop table; text size, hairlines, zebra and hover come from .ui-table-dense. */}
      <div className="ui-long-table hidden md:block">
        <div>
        <table className="ui-table-dense w-full border-collapse">
          <thead>
            <tr className="text-left">
              <SortableHeader label={t('flow.colA')} columnKey="colA" sort={sort} onSort={onSort} className="pr-3" />
              <SortableHeader label={t('flow.colB')} columnKey="colB" sort={sort} onSort={onSort} className="pr-3" />
              <SortableHeader label={t('flow.colCategory')} columnKey="category" sort={sort} onSort={onSort} className="pr-3" />
              <SortableHeader label={t('flow.colMetric')} columnKey="metric" sort={sort} onSort={onSort} className="pr-3" />
              <SortableHeader label={t('flow.colPort')} columnKey="port" sort={sort} onSort={onSort} className="pr-3" />
              <SortableHeader label={t('flow.colValue')} columnKey="value" sort={sort} onSort={onSort} />
            </tr>
          </thead>
          <tbody>
            {rows.map((f, i) => (
              <tr key={rowKey(f, i)} onClick={() => select(f)} className="cursor-pointer">
                <td className="max-w-56 truncate py-2 pr-3 font-medium" title={endpointLabel(f.a)}>{endpointLabel(f.a)}</td>
                <td className="max-w-56 truncate py-2 pr-3 font-medium" title={endpointLabel(f.b)}>{endpointLabel(f.b)}</td>
                <td className="py-2 pr-3"><CategoryChip category={f.category} /></td>
                <td className="py-2 pr-3 text-secondary">{t(`metric.${f.metric}`)}</td>
                <td className="py-2 pr-3 tabular-nums text-secondary">
                  {f.targetPort ?? '—'}
                </td>
                <td className="py-2 font-semibold tabular-nums">{formatMetricValue(f.metric, f.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
      {/* Mobile list */}
      <ul className="flex flex-col divide-y divide-black/5 md:hidden dark:divide-white/10">
        {rows.map((f, i) => (
          <li key={rowKey(f, i)}>
            <button
              type="button"
              onClick={() => select(f)}
              className="w-full py-3 text-left"
            >
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <span className="truncate" title={endpointLabel(f.a)}>{endpointLabel(f.a)}</span>
                <ArrowRight size={12} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
                {/* Its own share, so that a long name on the left does not push it out. */}
                <span className="max-w-[45%] shrink-0 truncate" title={endpointLabel(f.b)}>{endpointLabel(f.b)}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <CategoryChip category={f.category} />
                <span className="text-muted">{t(`metric.${f.metric}`)}</span>
                {f.targetPort != null ? <span className="text-muted">:{f.targetPort}</span> : null}
                <span className="ml-auto font-semibold tabular-nums">{formatMetricValue(f.metric, f.value)}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      <ShowMore {...more} />
      {selected ? <FlowDrawer flow={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
