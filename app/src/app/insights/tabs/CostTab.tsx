'use client';
// Cost tab (Task 4a): bento grid over the cost lens — stat tiles, category
// streamgraph, top-contributor toplist, category treemap and region arc map.
// Amounts are for a month, as on /cost; only one tile has the amount of the range.
import { useMemo } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { usePolling } from '@/lib/use-polling';
import { lensQuery } from '@/lib/analytics/filters';
import type { CostLensResult } from '@/lib/analytics/cost';
import { CATEGORY_ORDER } from '@/lib/chart-tokens';
import { formatBytes, formatUsd } from '@/lib/format';
import Widget from '@/components/analytics/Widget';
import Toplist, { type ToplistRow } from '@/components/analytics/Toplist';
import StatDelta from '@/components/charts/StatDelta';
import Treemap, { type TreemapDatum } from '@/components/charts/Treemap';
import StreamGraph from '@/components/charts/StreamGraph';
import RegionArcMap from '@/components/charts/RegionArcMap';
import { LensState, type TabProps } from './shared';

export default function CostTab({ filters }: TabProps) {
  const { t } = useLanguage();
  const usd = (n: number) => formatUsd(n, t);
  const { data, error, loading } = usePolling<CostLensResult>(
    `/api/analytics/cost${lensQuery(filters)}`,
  );
  const firstLoad = loading && !data;
  const factor = data?.monthFactor ?? 1;

  const treemapData: TreemapDatum[] = useMemo(
    () =>
      CATEGORY_ORDER.map((c) => ({
        name: t(`category.${c}`),
        value: (data?.byCategory[c]?.usd ?? 0) * factor,
      })).filter((d) => d.value > 0),
    [data, factor, t],
  );

  // Toplist contract: rows must arrive pre-sorted desc by value (USD).
  const topRows: ToplistRow[] = useMemo(
    () =>
      [...(data?.top ?? [])]
        .sort((a, b) => b.usd - a.usd)
        .slice(0, 10)
        .map((r) => ({ label: r.label, value: r.usd * factor, sub: formatBytes(r.bytes) })),
    [data, factor],
  );
  const arcs = useMemo(() => (data?.regionArcs ?? []).map((a) => ({ ...a, usd: a.usd * factor })), [data, factor]);

  const streamKeys = useMemo(
    () =>
      CATEGORY_ORDER.filter((c) =>
        (data?.stream ?? []).some((p) => (p.values[c] ?? 0) > 0),
      ),
    [data],
  );

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      <Widget title={t('insights.cost.total')} testId="widget-cost-total">
        <LensState loading={firstLoad} error={error}>
          <div className="ui-stat-row grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StatDelta
              label={t('cost.monthly')}
              value={usd((data?.totalUsd ?? 0) * factor)}
              testId="stat-cost-monthly"
            />
            <StatDelta label={t('cost.windowTotal')} value={usd(data?.totalUsd ?? 0)} testId="stat-cost-total" />
          </div>
        </LensState>
        <p className="mt-3 break-keep text-xs text-muted">{t('cost.estimateNote')}</p>
        <p className="mt-1 break-keep text-xs text-muted">{t('cost.monthNote')}</p>
      </Widget>

      <Widget
        title={t('insights.cost.stream')}
        testId="widget-cost-stream"
        className="xl:col-span-2"
      >
        <LensState loading={firstLoad} error={error}>
          <StreamGraph
            data={data?.stream ?? []}
            keys={streamKeys}
            valueFormatter={formatBytes}
            height={240}
          />
        </LensState>
      </Widget>

      <Widget title={t('insights.cost.topContributors')} testId="widget-cost-top" className="xl:col-span-2">
        <LensState loading={firstLoad} error={error}>
          <Toplist
            rows={topRows}
            valueFormatter={usd}
            testId="toplist-cost-top"
            subFit="below"
            sortable
            valueHeader={t('cost.perMonth')}
          />
        </LensState>
      </Widget>

      {/* Two short cards beside the long list. */}
      <div className="flex min-w-0 flex-col gap-4">
        <Widget title={t('insights.cost.byCategory')} testId="widget-cost-by-category">
          <LensState loading={firstLoad} error={error}>
            <Treemap data={treemapData} valueFormatter={usd} height={220} />
          </LensState>
        </Widget>

        <Widget title={t('insights.cost.regionArcs')} testId="widget-cost-regions" className="flex-1">
          <LensState loading={firstLoad} error={error}>
            <RegionArcMap arcs={arcs} />
          </LensState>
        </Widget>
      </div>
    </div>
  );
}
