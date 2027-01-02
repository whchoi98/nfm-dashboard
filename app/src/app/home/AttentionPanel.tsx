'use client';
// Right slide-over with every signal of one flow item (the look of AnomalyDetailPanel).
import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import type { AttentionItem } from '@/lib/analytics/attention';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { linkCluster, networkHref, searchHref, topologyHref } from './links';
import { attentionAnalysis, Severity, signalName, signalValues } from './signals';

const primaryCls =
  'ui-action rounded-lg px-3 py-2 text-center text-sm font-medium';
const secondaryCls =
  'ui-outline rounded-lg px-3 py-2 text-center text-sm font-medium';

export default function AttentionPanel({
  item,
  cluster,
  onClose,
}: {
  item: AttentionItem;
  /** The chosen cluster or 'all'. */
  cluster: string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const closeRef = useRef<HTMLButtonElement>(null);
  // Instances and IPs are not topology nodes.
  const onTopology = item.kind === 'service' || item.kind === 'pod';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Another layer (the chat, the quick jump) may have taken this Escape.
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <>
      <div className="fixed inset-0 z-[55] bg-black/20 dark:bg-black/40" onClick={onClose} aria-hidden />
      <aside
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const controls = event.currentTarget.querySelectorAll<HTMLElement>('button, a[href]');
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-label={item.name}
        data-testid="attention-detail"
        className="fixed inset-y-0 right-0 z-[55] flex w-full max-w-sm flex-col gap-4 overflow-y-auto bg-[var(--ui-card)] p-5 shadow-xl sm:w-96"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 break-all text-base font-semibold">{item.name}</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label={t('anomalies.detail.close')}
            onClick={onClose}
            className="shrink-0 rounded-lg p-2 text-muted hover:bg-black/5 hover:text-ink dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Severity severity={item.severity} analysis={attentionAnalysis(t, item, cluster)} />
          <span className="text-xs text-muted">{t('home.basis.hourPair')}</span>
        </div>

        <ul className="flex flex-col divide-y divide-[var(--ui-border)] border-t border-[var(--ui-border)]">
          {item.signals.map((s) => {
            const { value, baseline, change } = signalValues(t, s);
            return (
              <li key={`${s.kind}:${s.metric}`} className="py-3 text-sm">
                <p className="font-medium">{signalName(t, s)}</p>
                <dl className="mt-1 grid grid-cols-2 gap-x-3 text-xs">
                  {value !== null ? (
                    <>
                      <dt className="text-muted">{t('anomalies.detail.current')}</dt>
                      <dd className="text-right font-semibold tabular-nums">{value}</dd>
                    </>
                  ) : null}
                  {baseline !== null ? (
                    <>
                      <dt className="text-muted">{t('anomalies.detail.baseline')}</dt>
                      <dd className="text-right tabular-nums">{baseline}</dd>
                    </>
                  ) : null}
                </dl>
                {change ? <p className="mt-1 text-right text-xs tabular-nums">{change}</p> : null}
              </li>
            );
          })}
        </ul>

        <div className="mt-auto flex flex-col gap-2">
          <Link
            href={onTopology ? topologyHref(item.name, cluster) : searchHref(item.name)}
            className={primaryCls}
          >
            {t(onTopology ? 'anomalies.detail.openTopology' : 'home.attention.openSearch')}
          </Link>
          {item.namespace ? (
            <Link href={networkHref({ namespace: item.namespace, category: 'all', range: '1h', cluster: linkCluster(cluster, item.name) })} className={secondaryCls}>
              {t('anomalies.detail.openNetwork')}
            </Link>
          ) : null}
        </div>
      </aside>
    </>
  );
}
