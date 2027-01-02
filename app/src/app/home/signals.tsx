'use client';
// How an attention item's severity and signals read, shared by the list and the panel.
import StatusMark, { type StatusAnalysis } from '@/components/cards/StatusMark';
import type { AttentionItem } from '@/lib/analytics/attention';
import { signalText } from '@/lib/analytics/signal-text';
import { LAST_HOUR } from '@/lib/chat/page-analysis';
import type { T } from '@/lib/i18n/translate';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export { signalName, signalText, signalValues } from '@/lib/analytics/signal-text';

export function attentionAnalysis(t: T, item: AttentionItem, cluster: string): StatusAnalysis {
  const selected = item.clusters?.length === 1 ? item.clusters[0] : cluster;
  const scope = { ...LAST_HOUR, cluster: item.kind === 'alarm' ? 'all' : selected };
  const signals = item.signals.map((s) => signalText(t, s));
  const flow = item.kind !== 'alarm' && item.kind !== 'monitor';
  return {
    subject: item.name,
    evidence: [...signals, ...(flow ? [t('home.basis.hourPair')] : [])].join(', '),
    hint: item.kind === 'alarm' ? { kind: 'attention', view: scope }
      : { kind: item.kind === 'monitor' ? 'collection' : 'workload', focus: [item.name], view: scope },
  };
}

export function Severity({ id, severity, analysis }: { id?: string; severity: 'critical' | 'warn'; analysis: StatusAnalysis }) {
  const { t } = useLanguage();
  return (
    <StatusMark id={id} status={severity === 'critical' ? 'danger' : 'warn'} label={t(`anomalies.severity.${severity}`)} analysis={analysis} />
  );
}
