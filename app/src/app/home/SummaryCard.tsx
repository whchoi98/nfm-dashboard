'use client';
// One headline number of a role view; the whole card links to the page that explains it.
import { ArrowRight, CircleCheck, OctagonAlert, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import type { StatStatus } from '@/components/charts/StatDelta';
import { STATUS } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const STATUS_MARK = {
  ok: { Icon: CircleCheck, word: 'status.healthy' },
  warn: { Icon: TriangleAlert, word: 'anomalies.severity.warn' },
  danger: { Icon: OctagonAlert, word: 'anomalies.severity.critical' },
};

export function statusFor(
  v: number | null | undefined,
  warnAt: number,
  dangerAt: number,
): StatStatus | undefined {
  if (v == null) return undefined;
  return v >= dangerAt ? 'danger' : v >= warnAt ? 'warn' : 'ok';
}

export default function SummaryCard({
  testId,
  href,
  label,
  value,
  sub,
  status,
  basis,
  error = false,
}: {
  testId: string;
  href: string;
  label: string;
  value: string;
  sub?: string;
  status?: StatStatus;
  /** What the value covers, when it does not follow the filters. */
  basis?: string;
  /** The value could not be read. */
  error?: boolean;
}) {
  const { t } = useLanguage();
  const mark = status ? STATUS_MARK[status] : null;
  return (
    <Link
      href={href}
      data-testid={testId}
      className="ui-hairline group block min-w-0 rounded-card bg-surface p-4 text-ink dark:bg-white/5 dark:text-white"
    >
      <p className="flex items-center justify-between gap-2 text-xs font-medium text-ink/60 dark:text-white/60">
        <span className="min-w-0">{label}</span>
        <ArrowRight size={14} strokeWidth={1.5} aria-hidden className="shrink-0 group-hover:text-ink dark:group-hover:text-white" />
      </p>
      <p className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
        {mark && status ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold">
            <mark.Icon size={14} strokeWidth={2} aria-hidden style={{ color: STATUS[status] }} />
            {t(mark.word)}
          </span>
        ) : null}
      </p>
      {sub ? <p className="mt-1 text-xs text-ink/60 dark:text-white/60">{sub}</p> : null}
      {error ? <p className="mt-1 text-xs text-ink/60 dark:text-white/60">{t('common.error')}</p> : null}
      {basis ? <p className="mt-1 text-xs text-ink/60 dark:text-white/60">{basis}</p> : null}
    </Link>
  );
}
