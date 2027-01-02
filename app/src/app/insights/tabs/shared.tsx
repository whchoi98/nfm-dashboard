'use client';
// Shared plumbing for insights-hub tab components (4b's latency/dependencies/dns
// tabs reuse this): the common tab props and a per-widget lens state wrapper.
import { ChartNoAxesColumn, CloudOff } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { AnalyticsFilters } from '@/lib/analytics/filters';
import { breachSeverity, type Counts } from '@/lib/analytics/reliability';

/** Every hub tab receives the global filters and derives its lens query from them. */
export interface TabProps {
  filters: AnalyticsFilters;
  /** Chooses a cluster as the filter above the tabs does. */
  onCluster?: (cluster: string) => void;
}

/**
 * Widget body wrapper: error → common.error, first load → a shimmer skeleton
 * (announced as common.loading), empty → chart.empty in a dashed hairline box,
 * otherwise the chart itself. Charts with built-in empty states can skip
 * `empty`. Skeleton/empty chrome comes from the .ui-* utilities (globals.css).
 */
export function LensState({
  loading,
  error,
  empty = false,
  emptyLabel,
  children,
}: {
  loading: boolean;
  error: string | null;
  empty?: boolean;
  emptyLabel?: string;
  children: React.ReactNode;
}) {
  const { t } = useLanguage();
  if (error) {
    return (
      <p className="flex h-32 flex-col items-center justify-center gap-2 px-4 text-center text-sm text-muted">
        <CloudOff size={22} strokeWidth={1.5} aria-hidden />
        {t('common.error')}
      </p>
    );
  }
  if (loading) {
    return (
      <div role="status" className="flex h-32 flex-col justify-center gap-2.5">
        <div className="ui-skeleton h-3 w-2/5" aria-hidden />
        <div className="ui-skeleton h-3 w-full" aria-hidden />
        <div className="ui-skeleton h-3 w-4/5" aria-hidden />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  if (empty) {
    return (
      <p className="ui-empty flex h-32 flex-col items-center justify-center gap-2 px-4 text-center text-sm text-muted">
        <ChartNoAxesColumn size={22} strokeWidth={1.5} aria-hidden />
        {emptyLabel ?? t('chart.empty')}
      </p>
    );
  }
  return <>{children}</>;
}

/** The mark of a row in a list: the same rule as the operations home. */
export function breachStatus(row: Counts): 'ok' | 'warn' | 'danger' {
  const severity = breachSeverity(row);
  return severity === null ? 'ok' : severity === 'critical' ? 'danger' : 'warn';
}
