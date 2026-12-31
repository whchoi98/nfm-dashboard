'use client';

import { memo, useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import { figureView } from '@/lib/chat/figure-text';
import type { Figures } from '@/lib/chat/types';
import { useLanguage } from '@/lib/i18n/LanguageContext';

/** The figures of an answer, above its text. They come from the dashboard, not from the model. */
function ChatFigures({ figures }: { figures: Figures }) {
  const { t, lang } = useLanguage();
  const { caption, facts, tables, notes, empty } = useMemo(() => figureView(figures, t, lang), [figures, t, lang]);
  return (
    <div data-testid="chat-figures" className="mb-3 flex flex-col gap-3 border-b border-[var(--ui-border)] pb-3 text-[13px]">
      <p className="text-xs text-muted">{caption}</p>
      {facts.length ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
          {facts.map(({ label, text }) => (
            <div key={label} className="contents">
              <dt className="text-secondary">{label}</dt>
              <dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {tables.map(({ title, columns, rows, more }) => (
        <div key={title}>
          <div className="overflow-x-auto">
            <table className="ui-table-dense w-full">
              <caption className="pb-1 text-left text-xs font-medium text-secondary">{title}</caption>
              {rows.length ? (
                <>
                  <thead>
                    <tr>
                      {columns.map(({ label, numeric }) => (
                        <th key={label} scope="col"
                          className={`py-1 pr-3 align-bottom text-xs font-medium text-muted last:pr-0 ${numeric ? 'text-right' : 'text-left'}`}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i} className="align-top">
                        {row.map((text, j) => (
                          <td key={j} className={`py-1 pr-3 last:pr-0 ${columns[j].numeric
                            ? 'whitespace-nowrap text-right tabular-nums' : 'min-w-28 [overflow-wrap:anywhere]'}`}>
                            {text}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </>
              ) : null}
            </table>
          </div>
          {rows.length ? null : <p className="text-secondary">{empty}</p>}
          {more ? <p className="mt-1 text-xs text-muted">{more}</p> : null}
        </div>
      ))}
      {notes.map((note) => <p key={note} className="text-xs text-muted">{note}</p>)}
      {/* A new tab, so that the chat stays open. */}
      <a href={figures.href} target="_blank" rel="noreferrer"
        className="inline-flex items-center gap-1 self-start text-xs font-medium text-secondary underline hover:text-ink dark:hover:text-white">
        {t('chat.figures.open')}
        <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
        <span className="sr-only">{t('chat.figures.newTab')}</span>
      </a>
    </div>
  );
}

export default memo(ChatFigures);
