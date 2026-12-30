'use client';

import { CircleCheck, OctagonAlert, TriangleAlert } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';

const ICONS = { ok: CircleCheck, warn: TriangleAlert, danger: OctagonAlert };

/** Translation key of each status in words. */
export const STATUS_WORD = {
  ok: 'status.healthy',
  warn: 'anomalies.severity.warn',
  danger: 'anomalies.severity.critical',
};

/**
 * A status as icon and word on its STATUS color. The colors are pastels, which
 * disappear as an icon tint on a light card, so they fill the pill and the icon
 * and word are ink in both themes.
 */
export default function StatusPill({ status, label }: { status: keyof typeof STATUS; label: string }) {
  const Icon = ICONS[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-ink"
      style={{ backgroundColor: STATUS[status] }}
    >
      <Icon size={14} strokeWidth={2} aria-hidden />
      {label}
    </span>
  );
}
