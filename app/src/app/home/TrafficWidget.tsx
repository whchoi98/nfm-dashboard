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
        { name: cluster === 'all' ? t('overview.traffic.all') : cluster, area: true, points: total.points },
      ];
  const note = !total || (several && split) ? null
    : total.before === null ? t('overview.traffic.beforeFailed', { before })
    : total.notBefore.length > 0 ? t('overview.traffic.notBefore', { before, names: total.notBefore.join(', ') }) : null;
  return (
    <Widget
      title={t('overview.traffic')}
      className={className}
      testId="widget-overview-traffic"
      wrap
      actions={
        <div className="flex items-center gap-2">
          {several ? (
            <div role="group" aria-label={t('overview.traffic.lines')} className={switchGroupCls}>
              {([[false, 'overview.traffic.all'], [true, 'overview.traffic.perMonitor']] as const).map(([v, label]) => (
                <button key={label} type="button" aria-pressed={split === v} onClick={() => setSplit(v)} className={switchCls(split === v)}>
                  {t(label)}
                </button>
              ))}
            </div>
          ) : null}
          <a
            href={cloudWatchMetricsUrl()}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('monitors.viewInCloudWatch')}
            title={t('monitors.viewInCloudWatch')}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-[var(--ui-hover)] hover:text-[var(--ui-accent)]"
          >
            <ExternalLink size={16} strokeWidth={1.7} aria-hidden />
          </a>
        </div>
      }
    >
      <LensState loading={!data} error={!data && error ? 'failed' : null}>
        <TimeSeries
          series={series}
          valueFormatter={formatBytes}
          height={200}
          activeT={activeT}
          onActiveTimeChange={setActiveT}
        />
        {note ? <p className="mt-2 text-xs text-muted">{note}</p> : null}
      </LensState>
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{cloudWatchBasis(t, cluster)}</p>
    </Widget>
  );
}
