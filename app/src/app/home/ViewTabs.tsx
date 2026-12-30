'use client';
import { useRef, type KeyboardEvent } from 'react';
import { HOME_VIEWS, type HomeView } from '@/lib/analytics/entity-ranking';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export const HOME_PANEL_ID = 'home-view-panel';
export const homeTabId = (view: HomeView) => `home-tab-${view}`;

export default function ViewTabs({
  view,
  onSelect,
}: {
  view: HomeView | null;
  onSelect: (v: HomeView) => void;
}) {
  const { t } = useLanguage();
  const tabs = useRef<Partial<Record<HomeView, HTMLButtonElement | null>>>({});

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const last = HOME_VIEWS.length - 1;
    const target =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (target === null) return;
    e.preventDefault();
    const next = HOME_VIEWS[target];
    onSelect(next);
    tabs.current[next]?.focus();
  };

  return (
    <div role="tablist" aria-label={t('home.view.label')} className="flex flex-wrap gap-2">
      {HOME_VIEWS.map((v, i) => {
        const selected = v === view;
        return (
          <button
            key={v}
            ref={(el) => { tabs.current[v] = el; }}
            type="button"
            role="tab"
            id={homeTabId(v)}
            aria-selected={selected}
            aria-controls={HOME_PANEL_ID}
            tabIndex={selected || (view === null && i === 0) ? 0 : -1}
            onClick={() => onSelect(v)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`min-h-9 rounded-lg border px-4 py-1.5 text-sm font-medium ${
              selected
                ? 'border-transparent bg-ink text-white dark:bg-white dark:text-ink'
                : 'border-black/10 text-ink/70 hover:bg-black/5 dark:border-white/15 dark:text-white/70 dark:hover:bg-white/10'
            }`}
          >
            {t(`home.view.${v}`)}
          </button>
        );
      })}
    </div>
  );
}
