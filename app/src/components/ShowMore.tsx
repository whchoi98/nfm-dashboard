'use client';
// A long list shows its first rows, and a button opens the others: all at once below a short ranking
// (ShowAll), or step by step below a table that can have thousands (ShowMore with useFirstRows).
import { useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const buttonCls = 'min-h-9 rounded-lg text-xs font-medium text-secondary underline underline-offset-2';

/** Nothing when there is no rest. */
export function ShowAll({ rest, open, onToggle, describedBy }: {
  rest: number; open: boolean; onToggle: () => void;
  /** The id of the heading, where a page has several of these buttons. */
  describedBy?: string;
}) {
  const { t } = useLanguage();
  if (rest <= 0) return null;
  return (
    <button type="button" aria-expanded={open} aria-describedby={describedBy} onClick={onToggle} className={`mt-1 ${buttonCls}`}>
      {open ? t('common.showLess') : t('common.showMore', { n: rest })}
    </button>
  );
}

/** The first `step` rows, and `step` more with every click. Sorting, filters and new data keep the number. */
export function useFirstRows<T>(rows: T[], step = 50) {
  const [count, setCount] = useState(step);
  return {
    rows: rows.length > count ? rows.slice(0, count) : rows,
    more: { total: rows.length, shown: Math.min(rows.length, count), step, onMore: () => setCount(count + step) },
  };
}

/** How many of the rows are shown, and the button for the next ones. Nothing when all are shown from the start. */
export function ShowMore({ total, shown, step, onMore }: ReturnType<typeof useFirstRows>['more']) {
  const { t } = useLanguage();
  if (total <= step) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 text-xs text-muted">
      <span aria-live="polite" className="tabular-nums">{t('common.shownOf', { total, shown })}</span>
      {shown < total ? (
        <button type="button" onClick={onMore} className={buttonCls}>{t('common.showMore', { n: Math.min(step, total - shown) })}</button>
      ) : null}
    </div>
  );
}
