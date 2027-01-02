'use client';
// Traffic over the selected range: all of it next to the day or the week before, or per monitor.
// Wrap in HoverSyncProvider.
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { LensState } from '@/app/insights/tabs/shared';
import { useHoverSync } from '@/components/analytics/HoverSync';
import Widget from '@/components/analytics/Widget';
import TimeSeries from '@/components/charts/TimeSeries';
import { switchCls, switchGroupCls } from '@/components/ui/Controls';
import { cloudWatchMetricsUrl } from '@/lib/cloudwatch-url';
import { formatBytes } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import { cloudWatchBasis } from './basis';

export default function TrafficWidget({
  data,
  error,
  cluster,
  className,
}: {
  /** The payload of the selected range, or null while there is none. */
  data: Pick<KpisPayload, 'traffic' | 'total'> | null;
  error: boolean;
  /** The chosen cluster or 'all'. */
  cluster: string;
  className?: string;
}) {
  const { t } = useLanguage();
  const { activeT, setActiveT } = useHoverSync();
  const [split, setSplit] = useState(false);
  const { traffic = [], total } = data ?? {};
  const several = traffic.length > 1;
  const week = total?.daysBefore === 7;
  const before = t(week ? 'overview.traffic.lastWeek' : 'overview.traffic.yesterday');
  const series = (several && split) || !total
    ? traffic.map((s) => ({ name: s.label, points: s.points }))
    : [
        // First, so that it runs below the line of today.
        ...(total.before?.length ? [{ name: before, points: total.before, role: 'reference' as const }] : []),
        { name: cluster === 'all' ? t('overview.traffic.all') : cluster, points: total.points },
      ];
  const note = !total || (several && split) ? null
    : total.before === null ? t('overview.traffic.beforeFailed', { before })
    : total.notBefore.length > 0 ? t('overview.traffic.notBefore', { before, names: total.notBefore.join(', ') }) : null;
  return (
    <Widget
      title={t('overview.traffic')}
      className={className}
      testId="widget-overview-traffic"
      actions={
        <a
          href={cloudWatchMetricsUrl()}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1 text-xs font-medium text-muted hover:text-ink dark:hover:text-white"
        >
          {t('monitors.viewInCloudWatch')}
          <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
        </a>
      }
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{cloudWatchBasis(t, cluster)}</p>
        {several ? (
          <div role="group" aria-label={t('overview.traffic.lines')} className={switchGroupCls}>
            {([[false, 'overview.traffic.all'], [true, 'overview.traffic.perMonitor']] as const).map(([v, label]) => (
              <button key={label} type="button" aria-pressed={split === v} onClick={() => setSplit(v)} className={switchCls(split === v)}>
                {t(label)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <LensState loading={!data} error={!data && error ? 'failed' : null}>
        <TimeSeries
          series={series}
          valueFormatter={formatBytes}
          activeT={activeT}
          onActiveTimeChange={setActiveT}
        />
        {note ? <p className="mt-2 text-xs text-muted">{note}</p> : null}
      </LensState>
    </Widget>
  );
}
