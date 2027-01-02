'use client';
// One headline number of a role view; the whole card links to the page that explains it.
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import StatusMark, { STATUS_WORD } from '@/components/cards/StatusMark';
import type { StatStatus } from '@/components/charts/StatDelta';
import { useLanguage } from '@/lib/i18n/LanguageContext';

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
  analysisHint,
  basis,
  error = false,
}: {
  testId: string;
  href: string;
  label: string;
  value: string;
  sub?: string;
  status?: StatStatus;
  analysisHint?: import('@/lib/chat/types').ChatHint;
  /** What the value covers, when it does not follow the filters. */
  basis?: string;
  /** The value could not be read. */
  error?: boolean;
}) {
  const { t } = useLanguage();
  // Two parts, the label line and the body: the grid around the cards (.ui-stat-row) aligns both.
  return (
    <div data-testid={testId} className="ui-card relative min-w-0 transition-colors hover:border-[var(--ui-accent)] [&_button]:relative">
      <div className="flex min-h-5 items-center justify-between gap-2 text-xs font-medium text-muted">
        <span className="flex min-w-0 grow flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <Link href={href} className="after:absolute after:inset-0">{label}</Link>
          {status ? <StatusMark status={status} label={t(STATUS_WORD[status])}
            analysis={analysisHint && { subject: label, evidence: [value, sub, basis].filter(Boolean).join(', '), hint: analysisHint }} /> : null}
        </span>
        <ArrowRight size={14} strokeWidth={1.5} aria-hidden className="shrink-0 text-[var(--ui-accent)]" />
      </div>
      <div className="mt-2 flex flex-col gap-1 text-xs text-muted">
        <p className="text-2xl font-semibold tracking-tight tabular-nums text-ink dark:text-white">{value}</p>
        {sub ? <p>{sub}</p> : null}
        {error ? <p>{t('common.error')}</p> : null}
        {basis ? <p>{basis}</p> : null}
      </div>
    </div>
  );
}
