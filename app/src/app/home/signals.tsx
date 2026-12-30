'use client';
// How an attention item's severity and signals read, shared by the list and the panel.
import { OctagonAlert, TriangleAlert } from 'lucide-react';
import type { AttentionSignal } from '@/lib/analytics/attention';
import { formatAnomalyValue, type Anomaly } from '@/lib/analytics/anomalies';
import { STATUS } from '@/lib/chart-tokens';
import { formatBytes } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';

type T = (key: string, params?: Record<string, string | number>) => string;

export function signalName(t: T, s: AttentionSignal): string {
  if (s.kind === 'retrans' || s.kind === 'timeout') return t(`anomalies.kind.${s.kind}`);
  // A spike can be in bytes, retransmissions or timeouts, so the metric is named.
  if (s.kind === 'spike') return `${t('anomalies.kind.spike')} (${t(`metric.${s.metric}`)})`;
  if (s.kind === 'missing') return t('home.attention.missing');
  // Its value is the retransmission rate.
  if (s.kind === 'composite') return `${t('alerts.composite.title')} (${t('metric.RETRANSMISSIONS')})`;
  return t(s.kind === 'alarm' ? 'home.signal.alarm' : 'alerts.event.nhi');
}

function formatValue(s: AttentionSignal, v: number): string {
  if (s.kind === 'missing') return formatBytes(v);
  // Composite values are retransmission rates, formatted like a retrans signal.
  const kind = s.kind === 'spike' ? 'spike' : 'retrans';
  return formatAnomalyValue({ kind, metric: s.metric } as Anomaly, v);
}

/** The signal's numbers as display strings; null where the signal has none. */
export function signalValues(t: T, s: AttentionSignal) {
  const percent = s.changePct === null ? null : `${s.changePct > 0 ? '+' : ''}${Math.round(s.changePct)}%`;
  return {
    value: s.value === null ? null : formatValue(s, s.value),
    baseline: s.baseline === null ? null : formatValue(s, s.baseline),
    // A composite signal's change is that of the traffic volume, not of its value.
    change: percent === null
      ? null
      : t(s.kind === 'composite' ? 'home.signal.volume' : 'home.signal.change', { p: percent }),
  };
}

export function signalText(t: T, s: AttentionSignal): string {
  const { value, baseline, change } = signalValues(t, s);
  return [
    value === null ? signalName(t, s) : `${signalName(t, s)} ${value}`,
    baseline === null ? null : t('anomalies.vsBaseline', { baseline }),
    change,
  ].filter(Boolean).join(', ');
}

export function Severity({ severity }: { severity: 'critical' | 'warn' }) {
  const { t } = useLanguage();
  const Icon = severity === 'critical' ? OctagonAlert : TriangleAlert;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold">
      <Icon size={14} strokeWidth={2} aria-hidden style={{ color: STATUS[severity === 'critical' ? 'danger' : 'warn'] }} />
      {t(`anomalies.severity.${severity}`)}
    </span>
  );
}
