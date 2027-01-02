'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { CollectionStatus } from '@/lib/types';
import { formatCount, formatDateTime } from '@/lib/format';
import { Card } from '@/components/ui/Controls';
import StatusMark, { STATUS_WORD } from './StatusMark';

/** Last collection cycle stats (started/succeeded/failed/throttled + cycle time). */
export default function CollectionStatusCard({ status, basis }: {
  status: CollectionStatus | null;
  /** What it covers, when the page is about less. */
  basis?: string;
}) {
  const { t, lang } = useLanguage();
  const stats = status?.stats;
  const cells: { key: string; value: number | undefined; alert?: boolean }[] = [
    { key: 'status.started', value: stats?.started },
    { key: 'status.succeeded', value: stats?.succeeded },
    { key: 'status.failed', value: stats?.failed, alert: (stats?.failed ?? 0) > 0 },
    { key: 'status.throttled', value: stats?.throttled, alert: (stats?.throttled ?? 0) > 0 },
  ];
  return (
    <Card title={t('overview.collection')}>
      {basis ? <p className="mb-2 text-xs text-muted">{basis}</p> : null}
      {status ? (
        <>
          <dl className="grid grid-cols-2 gap-3">
            {cells.map((c) => (
              <div key={c.key}>
                <dt className="text-xs text-muted">{t(c.key)}</dt>
                <dd className="mt-0.5 flex flex-wrap items-center gap-2 text-lg font-semibold tabular-nums">
                  {c.value != null ? formatCount(c.value) : '—'}
                  {c.alert ? <StatusMark status="warn" label={t(STATUS_WORD.warn)}
                    analysis={{ subject: t(c.key), evidence: `${c.value} (${formatDateTime(status.cycleTs, lang)})`,
                      hint: { kind: 'collection', view: { cluster: 'all' } } }} /> : null}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted">
            {t('overview.lastCycle')}: {formatDateTime(status.cycleTs, lang)}
            {stats?.rows != null ? `, ${t('status.rows')}: ${formatCount(stats.rows)}` : ''}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted">{t('common.collecting')}</p>
      )}
    </Card>
  );
}
