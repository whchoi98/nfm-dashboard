'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Moon, RotateCw, Search, Sun, TriangleAlert } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';
import { isStale, useCollectionStatus } from '@/lib/collection-status';
import { clockTime } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { requestRefresh, usePendingRequests } from '@/lib/refresh-bus';
import { useTheme } from '@/lib/theme/ThemeContext';
import { APP_VERSION } from '@/lib/version';

function CollectionStatusLabel() {
  const { t } = useLanguage();
  const { data, error } = useCollectionStatus();
  const time = data?.cycleTs ? clockTime(data.cycleTs) : null;
  // A failed read leaves the age unknown, so it replaces the delay verdict of the last response.
  const warning = error
    ? t('common.collectionUnavailable')
    : data && isStale(data) ? t('common.collectionDelayed') : null;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
      {time && (
        <time dateTime={data!.cycleTs!} className="whitespace-nowrap">
          {/* Narrow screens show the time alone; screen readers always get the full label. */}
          <span className="sr-only sm:not-sr-only">{t('common.collectedAt', { time })}</span>
          <span aria-hidden className="sm:hidden">{time}</span>
        </time>
      )}
      {/* Always mounted: screen readers announce only changes inside an existing live region. */}
      <div role="status" className="flex empty:-ml-2">
        {warning && (
          <span
            className="flex items-center gap-1 whitespace-nowrap rounded-card px-2 py-0.5 text-ink"
            style={{ backgroundColor: STATUS.warn }}
          >
            <TriangleAlert size={14} strokeWidth={1.5} aria-hidden />
            {/* With no time to show, the words stay visible on narrow screens too. */}
            <span className={time ? 'sr-only sm:not-sr-only' : undefined}>{warning}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/** The running version. The bar stays in view on every page and width, so this is the one place that shows it. */
function ReleaseLink() {
  const { t } = useLanguage();
  const label = t('releases.open', { version: APP_VERSION });
  return (
    <Link
      href="/releases"
      data-testid="app-version"
      title={label}
      aria-label={label}
      className="-ml-2 flex h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-card px-2 text-xs font-medium text-muted tabular-nums hover:bg-surface hover:text-ink lg:h-9 dark:hover:bg-white/10 dark:hover:text-white"
    >
      <span className="hidden sm:inline">{t('releases.release')}</span>
      <span>v{APP_VERSION}</span>
    </Link>
  );
}

function QuickJumpButton({ onClick }: { onClick: () => void }) {
  const { t } = useLanguage();
  // The platform is unknown on the server, so the Mac hint appears after mount.
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return (
    <button
      type="button"
      onClick={onClick}
      title={t('quickjump.title')}
      aria-label={t('quickjump.title')}
      aria-keyshortcuts="Control+K Meta+K"
      className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-card text-muted hover:bg-surface hover:text-ink lg:h-9 lg:min-w-9 lg:px-2 dark:hover:bg-white/10 dark:hover:text-white"
    >
      <Search size={16} strokeWidth={1.5} aria-hidden />
      <kbd aria-hidden className="hidden font-sans text-xs lg:inline">{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export default function Topbar({ onOpenQuickJump }: { onOpenQuickJump: () => void }) {
  const pending = usePendingRequests() > 0;
  const { lang, setLang, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  return (
    <header
      data-testid="topbar"
      className="sticky top-0 z-40 flex h-14 shrink-0 items-center border-b border-black/5 bg-white px-4 dark:border-white/10 dark:bg-ink"
    >
      <ReleaseLink />
      <div className="ml-auto flex min-w-0 items-center pl-2">
        <CollectionStatusLabel />
      </div>
      <div className="ml-2 flex shrink-0 items-center gap-1">
        <QuickJumpButton onClick={onOpenQuickJump} />
        <button
          type="button"
          onClick={requestRefresh}
          aria-busy={pending}
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-muted hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <RotateCw
            size={16}
            strokeWidth={1.5}
            aria-hidden
            className={pending ? 'animate-spin motion-reduce:animate-none' : undefined}
          />
        </button>
        <button
          type="button"
          onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}
          title={t('common.switchLang')}
          aria-label={t('common.switchLang')}
          className="flex h-11 min-w-11 items-center justify-center rounded-card px-2 text-xs font-semibold text-muted hover:bg-surface hover:text-ink lg:h-9 lg:min-w-9 dark:hover:bg-white/10 dark:hover:text-white"
        >
          {lang === 'ko' ? 'ko' : 'EN'}
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          title={t('common.toggleTheme')}
          aria-label={t('common.toggleTheme')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-muted hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:hover:bg-white/10 dark:hover:text-white"
        >
          {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} aria-hidden /> : <Moon size={16} strokeWidth={1.5} aria-hidden />}
        </button>
      </div>
    </header>
  );
}
