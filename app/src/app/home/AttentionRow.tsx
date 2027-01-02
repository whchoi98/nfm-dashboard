'use client';
import { useId } from 'react';
import { ArrowUpRight, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { StatusMessage } from '@/components/cards/StatusMark';
import type { AttentionItem } from '@/lib/analytics/attention';
import { askInChat } from '@/lib/chat-launcher';
import { formatDateTime } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { IncidentRow } from '@/lib/incidents/types';
import { attentionHref, withQuery } from './links';
import { attentionAnalysis, Severity, signalText } from './signals';

const actionCls =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-[var(--ui-accent)] hover:bg-[var(--ui-selected)]';

export default function AttentionRow({
  item,
  cluster,
  incident,
  onOpen,
}: {
  item: AttentionItem;
  cluster: string;
  /** The recorded incident that it belongs to, where there is one. */
  incident: IncidentRow | undefined;
  onOpen: (opener: HTMLElement) => void;
}) {
  const { t, lang } = useLanguage();
  const nameId = useId();
  const actionId = useId();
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
      className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 last:pb-0 max-sm:items-start"
    >
      <Severity id={actionId} severity={item.severity} analysis={attentionAnalysis(t, item, cluster)} />
      <div className="min-w-0 flex-1 basis-48 xl:flex xl:items-center xl:gap-4">
        <p id={nameId} className="break-words text-sm font-semibold xl:w-80 xl:shrink-0" title={item.name}>{item.name}</p>
        <ul className="text-[13px] text-secondary xl:min-w-0 xl:flex-1">
          {item.signals.map((s, i) => (
            <li key={`${s.kind}:${s.metric}`} className="break-words">
              <StatusMessage htmlFor={actionId} className="block">{signals[i]}</StatusMessage>
            </li>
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
      <div className="ml-auto flex flex-wrap gap-2">
        {href ? (
          <Link href={href} aria-describedby={nameId} className={actionCls}>
            {t('home.attention.cause')}
            <ArrowUpRight size={14} aria-hidden />
          </Link>
        ) : (
          <button
            type="button"
            aria-describedby={nameId}
            onClick={(e) => onOpen(e.currentTarget)}
            className={actionCls}
          >
            {t('home.attention.cause')}
            <ArrowUpRight size={14} aria-hidden />
          </button>
        )}
        <button type="button" aria-describedby={nameId} onClick={ask} className="ui-outline inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium">
          <MessageCircle size={14} aria-hidden />
          {t('home.attention.ask')}
        </button>
      </div>
    </li>
  );
}
