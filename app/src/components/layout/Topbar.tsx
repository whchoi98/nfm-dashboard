'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { RotateCw, Search, TriangleAlert } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';
import { isStale, useCollectionStatus } from '@/lib/collection-status';
import { clockTime } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { requestRefresh, usePendingRequests } from '@/lib/refresh-bus';
import { APP_VERSION } from '@/lib/version';
import ChatButton from '@/components/chat/ChatButton';
import BrandMark from './BrandMark';
import DisplayButtons from './DisplayButtons';

function CollectionStatusLabel() {
  const { t } = useLanguage();
  const { data, error } = useCollectionStatus();
  const time = data?.cycleTs ? clockTime(data.cycleTs) : null;
  // A failed read leaves the age unknown, so it replaces the delay verdict of the last response.
  const warning = error
    ? t('common.collectionUnavailable')
    : data && isStale(data) ? t('common.collectionDelayed') : null;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted tabular-nums">
      {time && !warning && !data?.stats?.failed ? <span className="ui-live-dot shrink-0" aria-hidden /> : null}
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
            className="flex items-center gap-1 rounded-lg px-2 py-0.5 text-ink"
            style={{ backgroundColor: STATUS.warn }}
          >
            <TriangleAlert size={14} className="shrink-0" strokeWidth={1.5} aria-hidden />
            {/* With no time to show, the words stay visible on narrow screens too. */}
            <span className={time ? 'sr-only lg:not-sr-only' : 'hidden sm:inline'}>{warning}</span>
            {!time ? <span className="sm:hidden">{t('common.collectionShort')}</span> : null}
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
      className="order-first flex h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1 text-xs font-medium text-muted tabular-nums hover:text-[var(--ui-accent)] sm:order-none sm:ml-auto sm:mr-3 sm:px-2 lg:h-9"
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
      className="order-1 flex h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-muted hover:text-[var(--ui-accent)] sm:order-none sm:mr-3 sm:h-9 sm:w-full sm:min-w-11 sm:max-w-sm sm:border sm:border-[var(--ui-border)] sm:bg-[var(--ui-canvas)] sm:px-3"
    >
      <Search size={17} strokeWidth={1.8} aria-hidden className="shrink-0" />
      <span className="hidden flex-1 truncate text-left text-[13px] sm:block">{t('quickjump.placeholder')}</span>
      <kbd aria-hidden className="hidden shrink-0 rounded border border-[var(--ui-border)] bg-[var(--ui-card)] px-1.5 py-0.5 font-sans text-xs lg:inline">{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export default function Topbar({ onOpenQuickJump, chatButton }: {
  onOpenQuickJump: () => void;
  /** Where the focus goes when the chat closes (FloatingChat). */
  chatButton: React.Ref<HTMLButtonElement>;
}) {
  const pending = usePendingRequests() > 0;
  const { t } = useLanguage();

  return (
    <header
      data-testid="topbar"
      className="sticky top-0 z-40 flex h-14 shrink-0 items-center border-b border-[var(--ui-border)] bg-[var(--ui-card)] px-2 sm:px-6 xl:px-8"
    >
      <Link href="/" aria-label="NFM Dashboard" className="order-first mr-1 hidden min-[390px]:block sm:hidden">
        <BrandMark size={28} />
      </Link>
      <QuickJumpButton onClick={onOpenQuickJump} />
      <ReleaseLink />
      <div className="ml-auto flex min-w-0 items-center sm:ml-0 sm:shrink-0 sm:border-l sm:border-[var(--ui-border)] sm:pl-5">
        <CollectionStatusLabel />
      </div>
      <div className="order-2 flex shrink-0 items-center sm:ml-2 sm:gap-1">
        <button
          type="button"
          onClick={requestRefresh}
          aria-busy={pending}
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-muted hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <RotateCw
            size={17}
            strokeWidth={1.8}
            aria-hidden
            className={pending ? 'animate-spin motion-reduce:animate-none' : undefined}
          />
        </button>
        <DisplayButtons languageInMenu />
        <ChatButton ref={chatButton} />
      </div>
    </header>
  );
}
