'use client';
import { OctagonAlert, Sparkles, TriangleAlert } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';
import type { ChatHint } from '@/lib/chat/types';
import { analyzeInChat } from '@/lib/chat-launcher';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export type MarkStatus = keyof typeof STATUS | 'unknown';

export interface StatusAnalysis {
  subject: string;
  evidence?: string;
  hint: ChatHint;
}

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
export default function StatusMark({ status, label, testId, analysis, id }: {
  status: MarkStatus; label: string; testId?: string; analysis?: StatusAnalysis; id?: string;
}) {
  if (status === 'ok' || status === 'unknown') {
    return <span data-testid={testId} className="shrink-0 whitespace-nowrap text-xs font-medium text-muted">{label}</span>;
  }
  const Icon = status === 'warn' ? TriangleAlert : OctagonAlert;
  const cls = 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold text-ink';
  const content = <><Icon size={14} strokeWidth={1.5} aria-hidden />{label}</>;
  if (!analysis) return <span data-testid={testId} className={cls} style={{ backgroundColor: STATUS[status] }}>{content}</span>;

  return <AnalyzeStatus {...{ id, analysis, label, testId, cls, status }}>{content}</AnalyzeStatus>;
}

/** Extend the badge's hit area to the reading without a second tab stop or a second send handler. */
export function StatusMessage({ htmlFor, className, children }: {
  htmlFor: string; className?: string; children: React.ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <label htmlFor={htmlFor} title={t('analyze.button')} onClick={(event) => event.stopPropagation()}
      className={`cursor-pointer hover:underline hover:underline-offset-2 ${className ?? ''}`}>
      {children}
    </label>
  );
}

function AnalyzeStatus({ id, analysis, label, testId, cls, status, children }: {
  id?: string; analysis: StatusAnalysis; label: string; testId?: string; cls: string; status: keyof typeof STATUS; children: React.ReactNode;
}) {
  const { t } = useLanguage();
  const { subject, evidence, hint } = analysis;
  const title = t('analyze.statusAction', { label, subject });
  return (
    <button
      type="button" id={id} data-testid={testId} title={title} aria-label={title}
      className={`${cls} min-h-6 hover:underline hover:underline-offset-2`}
      style={{ backgroundColor: STATUS[status] }}
      onClick={(e) => {
        e.stopPropagation();
        const details = [subject, label, evidence].filter(Boolean).join(', ');
        analyzeInChat(t('analyze.statusQuestion', { details }), { ...hint, deep: true, exact: true });
      }}
    >
      {children}<Sparkles size={12} aria-hidden className="print:hidden" />
    </button>
  );
}
