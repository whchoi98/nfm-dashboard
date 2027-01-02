'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Languages, MoreHorizontal, X } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import LogoutLink from './LogoutLink';
import { NAV_ITEMS, isActive } from './nav';

const PRIMARY_HREFS = ['/', '/topology', '/flows', '/diagnose'];
const primary = NAV_ITEMS.filter(({ href }) => PRIMARY_HREFS.includes(href));
const more = NAV_ITEMS.filter(({ href }) => !PRIMARY_HREFS.includes(href));

const tabStyle = (active: boolean) =>
  `flex min-h-14 flex-auto flex-col items-center justify-center gap-1 whitespace-nowrap border-t-2 px-1 text-xs ${
    active ? 'border-[var(--ui-accent)] font-semibold text-[var(--ui-accent)]' : 'border-transparent text-muted'
  }`;

export default function MobileTabs() {
  const pathname = usePathname();
  const { t, lang, setLang } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const moreActive = more.some(({ href }) => isActive(pathname, href));

  // The native modal keeps keyboard focus in the sheet and returns it on Escape.
  useEffect(() => {
    if (!moreOpen || !sheet.current) return;
    const dialog = sheet.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    const desktop = window.matchMedia?.('(min-width: 64rem)');
    const close = () => dialog.close();
    desktop?.addEventListener('change', close);
    return () => desktop?.removeEventListener('change', close);
  }, [moreOpen]);

  return (
    <nav aria-label={t('nav.main')} className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--ui-border)] bg-[var(--ui-card)] pb-[env(safe-area-inset-bottom)] lg:hidden">
      {moreOpen && (
        <dialog
          ref={sheet}
          aria-label={t('nav.more')}
          onClose={() => setMoreOpen(false)}
          onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
          className="fixed inset-x-0 top-auto bottom-0 mx-auto max-h-none w-full max-w-xl rounded-t-2xl bg-[var(--ui-card)] text-[var(--ui-title)] backdrop:bg-black/40"
        >
          <div className="flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-1">
            <h2 className="ui-section-title">{t('nav.more')}</h2>
            <button
              type="button"
              onClick={() => sheet.current?.close()}
              className="flex h-11 w-11 items-center justify-center rounded-lg text-muted"
              aria-label={t('common.close')}
            >
              <X size={20} aria-hidden />
            </button>
          </div>
          <div className="grid max-h-[calc(85dvh-4rem)] grid-cols-2 gap-1 overflow-y-auto overscroll-contain p-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {more.map(({ href, key, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={() => sheet.current?.close()}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm ${
                    active ? 'bg-[var(--ui-selected)] font-semibold text-[var(--ui-accent)]' : 'text-secondary'
                  }`}
                >
                  <Icon size={17} strokeWidth={1.7} className="shrink-0" aria-hidden />
                  {t(key)}
                </Link>
              );
            })}
            <div className="col-span-2 mt-2 flex flex-wrap items-center justify-between border-t border-[var(--ui-border)] pt-2">
              <button
                type="button"
                onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}
                className="flex min-h-11 items-center gap-2 px-2 text-sm text-muted sm:hidden"
              >
                <Languages size={17} strokeWidth={1.7} aria-hidden />
                {t('common.otherLang')}
              </button>
              <LogoutLink className="min-h-11 gap-2" />
            </div>
          </div>
        </dialog>
      )}
      <div className="flex">
        {primary.map(({ href, key, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-label={t(key)}
              aria-current={active ? 'page' : undefined}
              className={tabStyle(active)}
            >
              <Icon size={19} strokeWidth={active ? 2 : 1.7} aria-hidden />
              {href === '/' ? t('nav.homeShort') : t(key)}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          className={tabStyle(moreActive || moreOpen)}
        >
          <MoreHorizontal size={19} strokeWidth={1.7} aria-hidden />
          {t('nav.more')}
        </button>
      </div>
    </nav>
  );
}
