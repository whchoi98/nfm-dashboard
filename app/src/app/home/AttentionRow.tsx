'use client';
import { useId } from 'react';
import Link from 'next/link';
import type { AttentionItem } from '@/lib/analytics/attention';
import { askInChat } from '@/lib/chat-launcher';
import { formatDateTime } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { IncidentRow } from '@/lib/incidents/types';
import { attentionHref, withQuery } from './links';
import { Severity, signalText } from './signals';

const actionCls =
  'inline-flex min-h-9 items-center rounded-lg border border-black/10 px-3 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10';

export default function AttentionRow({
  item,
  incident,
  onOpen,
}: {
  item: AttentionItem;
  /** The recorded incident that it belongs to, where there is one. */
  incident: IncidentRow | undefined;
  onOpen: (opener: HTMLElement) => void;
}) {
  const { t, lang } = useLanguage();
  const nameId = useId();
  const href = attentionHref(item);
  const signals = item.signals.map((s) => signalText(t, s));
  const ask = () =>
    askInChat(t('home.attention.question', {
      name: item.name,
      signals: signals.join('; '),
      period: t('home.basis.hourPair'),
    }), {
      deep: true,
      ...(item.kind === 'alarm' ? { kind: 'attention' }
        : item.kind === 'monitor' ? { kind: 'collection' }
        // The list shows every category, whatever the filter of the page is.
        : { kind: 'workload', focus: [item.name], view: { category: 'all' } }),
    });

  return (
    <li
      data-testid="attention-row"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 last:pb-0 max-sm:items-start"
    >
      <Severity severity={item.severity} />
      {/* Side by side on wide screens, so that the metrics below the card stay in view. */}
      <div className="min-w-0 flex-1 basis-48 xl:flex xl:items-center xl:gap-4">
        <p id={nameId} className="truncate text-sm font-medium xl:w-80 xl:shrink-0" title={item.name}>{item.name}</p>
        <ul className="text-xs text-secondary xl:min-w-0 xl:flex-1">
          {item.signals.map((s, i) => (
            <li key={`${s.kind}:${s.metric}`} className="break-words">{signals[i]}</li>
          ))}
          {incident ? (
            <li className="break-words">
              <Link
                href={withQuery('/incidents', { id: incident.id })}
                aria-describedby={nameId}
                className="mr-2 font-medium underline"
              >
                {t('nav.incidents')}
              </Link>
              {t('home.attention.since', {
                time: formatDateTime(incident.start, lang), owner: incident.owner ?? t('incidents.noOwner'),
              })}
            </li>
          ) : null}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        {href ? (
          <Link href={href} aria-describedby={nameId} className={actionCls}>
            {t('home.attention.cause')}
          </Link>
        ) : (
          <button
            type="button"
            aria-describedby={nameId}
            onClick={(e) => onOpen(e.currentTarget)}
            className={actionCls}
          >
            {t('home.attention.cause')}
          </button>
        )}
        <button type="button" aria-describedby={nameId} onClick={ask} className={actionCls}>
          {t('home.attention.ask')}
        </button>
      </div>
    </li>
  );
}
