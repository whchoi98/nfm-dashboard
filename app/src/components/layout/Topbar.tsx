'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Moon, RotateCw, Search, Sun, TriangleAlert } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';
import { isStale, useCollectionStatus } from '@/lib/collection-status';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { requestRefresh, usePendingRequests } from '@/lib/refresh-bus';
import { useTheme } from '@/lib/theme/ThemeContext';

/** HH:mm in the browser's time zone. */
const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function CollectionStatusLabel() {
  const { t } = useLanguage();
  // /api/status needs a session, so /login would only get a 401.
  const onLogin = usePathname() === '/login';
  const { data, error } = useCollectionStatus(!onLogin);
  if (onLogin) return null;

  const time = data?.cycleTs ? clockTime(data.cycleTs) : null;
  // A failed read leaves the age unknown, so it replaces the delay verdict of the last response.
  const warning = error
    ? t('common.collectionUnavailable')
    : data && isStale(data) ? t('common.collectionDelayed') : null;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-ink/60 dark:text-white/60">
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
            <TriangleAlert size={14} strokeWidth={2} aria-hidden />
            {/* With no time to show, the words stay visible on narrow screens too. */}
            <span className={time ? 'sr-only sm:not-sr-only' : undefined}>{warning}</span>
          </span>
        )}
      </div>
    </div>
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
      className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-card text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:min-w-9 lg:px-2 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
    >
      <Search size={16} strokeWidth={1.5} aria-hidden />
      <kbd aria-hidden className="hidden font-sans text-xs lg:inline">{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export default function Topbar({ onOpenQuickJump }: { onOpenQuickJump?: () => void }) {
  const pending = usePendingRequests() > 0;
  const { lang, setLang, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  return (
    <header
      data-testid="topbar"
      className="sticky top-0 z-40 flex h-14 shrink-0 items-center border-b border-black/5 bg-white px-4 dark:border-white/10 dark:bg-ink"
    >
      <div className="ml-auto flex min-w-0 items-center">
        <CollectionStatusLabel />
      </div>
      <div className="ml-2 flex shrink-0 items-center gap-1">
        {onOpenQuickJump && <QuickJumpButton onClick={onOpenQuickJump} />}
        <button
          type="button"
          onClick={requestRefresh}
          aria-busy={pending}
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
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
          className="flex h-11 min-w-11 items-center justify-center rounded-card px-2 text-xs font-semibold text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:min-w-9 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
        >
          {lang === 'ko' ? 'ko' : 'EN'}
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          title={t('common.toggleTheme')}
          aria-label={t('common.toggleTheme')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
        >
          {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} aria-hidden /> : <Moon size={16} strokeWidth={1.5} aria-hidden />}
        </button>
      </div>
    </header>
  );
}
