'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import StatusMark from './StatusMark';

/**
 * Network health in words.
 * value: NFM HealthIndicator, 0 = healthy, >0 = degraded, null = unknown or still collecting.
 */
export default function StatusBadge({ value, testId, monitor, cluster }: {
  value: number | null; testId?: string; monitor?: string; cluster?: string;
}) {
  const { t } = useLanguage();
  if (value == null) return <StatusMark status="unknown" label={t('status.unknown')} testId={testId} />;
  return value === 0
    ? <StatusMark status="ok" label={t('status.healthy')} testId={testId} />
    : <StatusMark status="danger" label={t('status.degraded')} testId={testId}
        analysis={{ subject: [monitor, t('monitors.nhi')].filter(Boolean).join(' '),
          hint: { kind: 'collection', focus: monitor ? [monitor] : undefined,
            view: { namespace: 'all', category: 'all', ...(cluster && { cluster }) } } }} />;
}
