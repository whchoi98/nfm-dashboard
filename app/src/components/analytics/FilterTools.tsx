'use client';

import { Bookmark, BookmarkPlus, Check, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { SharedFilters } from '@/lib/analytics/filters';
import {
  filterLink, NAME_LIMIT, parseSavedFilters, SAVED_FILTERS_KEY, sharedFilters,
  type FilterContext, type SavedFilter,
} from '@/lib/analytics/saved-filters';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { T } from '@/lib/i18n/translate';
import ToolDialog, { CopyText } from '@/components/ui/ToolDialog';

export interface FilterToolsProps {
  filters: SharedFilters;
  context: FilterContext;
  onApply: (filters: SharedFilters) => void;
}

function summary(t: T, f: SharedFilters) {
  return [
    t(`filter.range.${f.range}`),
    f.cluster === 'all' ? t('filter.everyCluster') : f.cluster,
    f.namespace === 'all' ? t('filter.everyNamespace') : f.namespace,
    f.category === 'all' ? t('filter.everyCategory') : t(`category.${f.category}`),
  ].join(' / ');
}

function load() {
  try { return parseSavedFilters(sessionStorage.getItem(SAVED_FILTERS_KEY)); }
  catch { return []; }
}

function FilterDialog({ filters, context, onApply, close }: FilterToolsProps & { close: () => void }) {
  const { t } = useLanguage();
  const [saved, setSaved] = useState(load);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const name = draft.trim();
  const link = filterLink(window.location.origin, context, filters);

  function persist(next: SavedFilter[], message: string) {
    try { sessionStorage.setItem(SAVED_FILTERS_KEY, JSON.stringify(next)); }
    catch {
      setError('savedFilters.blocked');
      setNotice('');
      return;
    }
    setSaved(next);
    setRemoving(null);
    setDraft('');
    setError('');
    setNotice(message);
  }

  function save() {
    if (!name) return;
    if (saved.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      setError('savedFilters.duplicate');
      setNotice('');
      return;
    }
    persist([{ name, filters: sharedFilters(filters) }, ...saved], 'savedFilters.saved');
  }

  return (
    <ToolDialog title={t('savedFilters.title')} onClose={close}>
      <div className="flex flex-col gap-2 rounded-xl bg-[var(--ui-canvas)] p-3">
        <h3 className="text-xs font-semibold text-muted">{t('savedFilters.current')}</h3>
        <p className="font-medium">{summary(t, filters)}</p>
        <CopyText text={link} label={t('savedFilters.copy')} />
        <p className="text-xs leading-5 text-muted">{t('savedFilters.linkHint')}</p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex flex-col gap-2">
        <label className="text-sm font-semibold" htmlFor="preset-name">{t('savedFilters.name')}</label>
        <div className="flex items-center gap-2">
          <input id="preset-name" autoComplete="off" maxLength={NAME_LIMIT} placeholder={t('savedFilters.placeholder')}
            value={draft} onChange={(e) => { setDraft(e.target.value); setError(''); setNotice(''); }}
            className="ui-outline h-10 min-w-0 flex-1 rounded-lg px-3 text-base sm:text-sm" />
          <button type="submit" className="ui-action inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 font-medium disabled:opacity-50" disabled={!name}>
            <BookmarkPlus size={16} aria-hidden />{t('savedFilters.save')}
          </button>
        </div>
        <p className="text-xs leading-5 text-muted">{t('savedFilters.hint')}</p>
        {error ? <p role="alert" className="text-xs text-[var(--ui-alert)]">{t(error)}</p> : null}
        <span role="status" className="sr-only">{notice && t(notice)}</span>
      </form>
      {saved.length > 0 ? (
        <section className="border-t border-[var(--ui-border)] pt-3">
          <h3 className="mb-1 text-sm font-semibold">{t('savedFilters.list', { n: saved.length })}</h3>
          <ul className="divide-y divide-[var(--ui-border)]">
            {saved.map((entry) => (
              <li key={entry.name} className="flex items-center gap-2 py-1">
                <button type="button" className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg p-2 text-left hover:bg-[var(--ui-hover)]"
                  aria-label={t('savedFilters.apply', { name: entry.name })} onClick={() => { onApply(entry.filters); close(); }}>
                  <span className="font-medium text-[var(--ui-accent)]">{entry.name}</span>
                  <span className="text-xs leading-5 text-muted">{summary(t, entry.filters)}</span>
                </button>
                {removing === entry.name ? (
                  <div className="flex shrink-0 flex-wrap gap-1 text-xs">
                    <button type="button" className="min-h-10 px-1" onClick={() => setRemoving(null)}>{t('tools.cancel')}</button>
                    <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 font-medium text-[var(--ui-alert)]"
                      onClick={() => persist(saved.filter((item) => item !== entry), 'savedFilters.removed')}>
                      <Check size={14} aria-hidden />{t('savedFilters.delete')}
                    </button>
                  </div>
                ) : (
                  <button type="button" aria-label={t('savedFilters.remove', { name: entry.name })}
                    onClick={() => setRemoving(entry.name)}
                    className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-[var(--ui-hover)] hover:text-[var(--ui-alert)]">
                    <Trash2 size={16} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </ToolDialog>
  );
}

export default function FilterTools(props: FilterToolsProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="ui-outline ml-auto inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium md:min-h-[38px] md:px-3">
        <Bookmark size={15} aria-hidden />{t('savedFilters.title')}
      </button>
      {open ? <FilterDialog {...props} close={() => setOpen(false)} /> : null}
    </>
  );
}
