import { OctagonAlert, TriangleAlert } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';

export type MarkStatus = keyof typeof STATUS | 'unknown';

/** Translation key of each status in words. */
export const STATUS_WORD: Record<MarkStatus, string> = {
  ok: 'status.healthy',
  warn: 'anomalies.severity.warn',
  danger: 'anomalies.severity.critical',
  unknown: 'status.unknown',
};

/**
 * The one way to show a status. Only a problem gets a pill with an icon, so it
 * stands out; normal and unknown are plain words. The STATUS colors are pastels,
 * which disappear as an icon tint on a light card, so they fill the pill and the
 * icon and word are ink in both themes.
 */
export default function StatusMark({ status, label, testId }: { status: MarkStatus; label: string; testId?: string }) {
  if (status === 'ok' || status === 'unknown') {
    return <span data-testid={testId} className="shrink-0 whitespace-nowrap text-xs font-medium text-muted">{label}</span>;
  }
  const Icon = status === 'warn' ? TriangleAlert : OctagonAlert;
  return (
    <span
      data-testid={testId}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold text-ink"
      style={{ backgroundColor: STATUS[status] }}
    >
      <Icon size={14} strokeWidth={1.5} aria-hidden />
      {label}
    </span>
  );
}
