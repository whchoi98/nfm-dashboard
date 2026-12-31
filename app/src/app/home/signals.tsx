'use client';
// How an attention item's severity and signals read, shared by the list and the panel.
import StatusMark from '@/components/cards/StatusMark';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export { signalName, signalText, signalValues } from '@/lib/analytics/signal-text';

export function Severity({ severity }: { severity: 'critical' | 'warn' }) {
  const { t } = useLanguage();
  return (
    <StatusMark status={severity === 'critical' ? 'danger' : 'warn'} label={t(`anomalies.severity.${severity}`)} />
  );
}
