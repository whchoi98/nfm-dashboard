'use client';
import { useId } from 'react';
import Link from 'next/link';
import type { AttentionItem } from '@/lib/analytics/attention';
import { askInChat } from '@/lib/chat-launcher';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { attentionHref } from './links';
import { Severity, signalText } from './signals';

const actionCls =
  'inline-flex min-h-9 items-center rounded-lg border border-black/10 px-3 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10';

export default function AttentionRow({
  item,
  onOpen,
}: {
  item: AttentionItem;
  onOpen: (opener: HTMLElement) => void;
}) {
  const { t } = useLanguage();
  const nameId = useId();
  const href = attentionHref(item);
  const signals = item.signals.map((s) => signalText(t, s));
  const ask = () =>
    askInChat(t('home.attention.question', {
      name: item.name,
      signals: signals.join('; '),
      period: t('home.basis.hourPair'),
    }));

  return (
    <li
      data-testid="attention-row"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-black/5 px-3 py-2 dark:bg-white/5 xl:py-1"
    >
      <Severity severity={item.severity} />
      {/* Side by side on wide screens, so that the metrics below the card stay in view. */}
      <div className="min-w-0 flex-1 basis-48 xl:flex xl:items-center xl:gap-4">
        <p id={nameId} className="truncate text-sm font-medium xl:w-56 xl:shrink-0" title={item.name}>{item.name}</p>
        <ul className="text-xs text-ink/60 dark:text-white/60 xl:min-w-0 xl:flex-1">
          {item.signals.map((s, i) => (
            <li key={`${s.kind}:${s.metric}`} className="break-words">{signals[i]}</li>
          ))}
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
