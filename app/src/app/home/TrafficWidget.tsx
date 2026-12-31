'use client';
// Traffic per monitor over the selected range. Wrap in HoverSyncProvider.
import { ExternalLink } from 'lucide-react';
import { LensState } from '@/app/insights/tabs/shared';
import { useHoverSync } from '@/components/analytics/HoverSync';
import Widget from '@/components/analytics/Widget';
import TimeSeries from '@/components/charts/TimeSeries';
import { cloudWatchMetricsUrl } from '@/lib/cloudwatch-url';
import { formatBytes } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { KpisPayload } from '@/lib/overview-metrics';
import { cloudWatchBasis } from './basis';

export default function TrafficWidget({
  traffic,
  error,
  cluster,
  className,
}: {
  /** The series of the selected range, or null while there is none. */
  traffic: KpisPayload['traffic'] | null;
  error: boolean;
  /** The chosen cluster or 'all'. */
  cluster: string;
  className?: string;
}) {
  const { t } = useLanguage();
  const { activeT, setActiveT } = useHoverSync();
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
      <p className="mb-2 text-xs text-muted">{cloudWatchBasis(t, cluster)}</p>
      <LensState loading={!traffic} error={!traffic && error ? 'failed' : null}>
        <TimeSeries
          series={(traffic ?? []).map((s) => ({ name: s.label, points: s.points }))}
          valueFormatter={formatBytes}
          activeT={activeT}
          onActiveTimeChange={setActiveT}
        />
      </LensState>
    </Widget>
  );
}
