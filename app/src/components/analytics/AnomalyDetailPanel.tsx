'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { linkCluster, topologyHref, withQuery } from '@/app/home/links';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import StatusMark from '@/components/cards/StatusMark';
import { entityLabel, formatNumber } from '@/lib/format';
import { anomalyValuesText, eventsText, formatAnomalyValue } from '@/lib/analytics/anomalies';
import type { AnomalyTarget } from '@/lib/analytics/target-groups';

export default function AnomalyDetailPanel({
  target,
  cluster,
  onClose,
}: {
  target: AnomalyTarget;
  /** The chosen cluster or 'all'. */
  cluster: string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  // Only a Kubernetes name has a namespace; the two pages cannot find an address or an instance ID.
  const namespace = target.label.includes('/') ? target.label.split('/')[0] : null;
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Escape closes the panel (dialog convention).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Another layer, such as the chat, may have taken this Escape.
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Move focus into the dialog on open (minimal focus management — not a
  // full focus-trap; the close button is the first interactive control).
  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  return (
    <>
      {/* Backdrop — click to close. */}
      <div
        className="fixed inset-0 z-[55] bg-black/20 dark:bg-black/40"
        onClick={onClose}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={target.label}
        data-testid="anomaly-detail"
        className="fixed inset-y-0 right-0 z-[55] flex w-full max-w-sm flex-col gap-4 overflow-y-auto bg-surface p-5 shadow-xl dark:bg-ink sm:w-96"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 break-all text-base font-semibold">{entityLabel(target.label, t)}</h2>
          <button
            ref={closeButtonRef}
            type="button"
            data-testid="anomaly-detail-close"
            aria-label={t('anomalies.detail.close')}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1 text-muted hover:bg-black/5 hover:text-ink dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>

        <ul className="flex flex-col divide-y divide-[var(--ui-border)] border-t border-[var(--ui-border)]">
          {target.anomalies.map((a) => {
            const made = eventsText(a, t);
            return (
              <li key={`${a.kind}:${a.metric}`} className="flex flex-col gap-3 py-3">
                <p className="flex flex-wrap items-center gap-2">
                  <StatusMark
                    status={a.severity === 'critical' ? 'danger' : 'warn'}
                    label={t(`anomalies.severity.${a.severity}`)}
                    analysis={{ subject: target.label, evidence: anomalyValuesText(a, t),
                      hint: { kind: 'workload', focus: [target.label], view: { cluster } } }}
                  />
                  <span className="text-xs text-secondary">{t(`anomalies.kind.${a.kind}`)}</span>
                </p>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted">{t('anomalies.detail.metric')}</dt>
                  <dd className="text-right font-medium">{t(`metric.${a.metric}`)}</dd>
                  <dt className="text-muted">{t('anomalies.detail.current')}</dt>
                  <dd className="text-right font-semibold tabular-nums">{formatAnomalyValue(a, a.value)}</dd>
                  <dt className="text-muted">{t('anomalies.detail.baseline')}</dt>
                  <dd className="text-right tabular-nums">{formatAnomalyValue(a, a.baseline)}</dd>
                  <dt className="text-muted">{t('anomalies.detail.overshoot')}</dt>
                  <dd className="text-right font-semibold tabular-nums">×{formatNumber(a.value / Math.max(a.baseline, 1e-9))}</dd>
                  {made ? (
                    <>
                      <dt className="text-muted">{t('anomalies.detail.events')}</dt>
                      <dd className="text-right tabular-nums">{made}</dd>
                    </>
                  ) : null}
                </dl>
              </li>
            );
          })}
        </ul>

        <div className="mt-auto flex flex-col gap-2">
          <Link
            href={namespace ? topologyHref(target.label, cluster) : '/topology'}
            data-testid="anomaly-link-topology"
            className="rounded-lg bg-ink px-3 py-2 text-center text-sm font-medium text-white hover:opacity-90 dark:bg-white dark:text-ink"
          >
            {t('anomalies.detail.openTopology')}
          </Link>
          <Link
            href={namespace ? withQuery('/network', { ns: namespace, cluster: linkCluster(cluster, target.label) }) : '/network'}
            data-testid="anomaly-link-network"
            className="rounded-lg border border-black/10 px-3 py-2 text-center text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            {t('anomalies.detail.openNetwork')}
          </Link>
          <AnalyzeButton topic="anomaly" focus={[target.label]}
            params={{ name: entityLabel(target.label, t), values: target.anomalies.map((a) => anomalyValuesText(a, t)).join('; ') }} />
        </div>
      </aside>
    </>
  );
}
