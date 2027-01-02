'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Languages, MoreHorizontal } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import LogoutLink from './LogoutLink';
import { NAV_ITEMS, isActive } from './nav';

const PRIMARY_HREFS = ['/', '/topology', '/flows', '/diagnose'];

export default function MobileTabs() {
  const pathname = usePathname();
  const { t, lang, setLang } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);

  const primary = NAV_ITEMS.filter(({ href }) => PRIMARY_HREFS.includes(href));
  const more = NAV_ITEMS.filter(({ href }) => !PRIMARY_HREFS.includes(href));
  const moreActive = more.some(({ href }) => isActive(pathname, href));

  return (
    <nav className="lg:hidden fixed bottom-0 inset-x-0 z-50 border-t border-black/5 bg-white pb-[env(safe-area-inset-bottom)] dark:border-white/10 dark:bg-ink">
      {moreOpen && (
        <div className="absolute bottom-full inset-x-0 max-h-[calc(100dvh-8rem)] overflow-y-auto border-t border-black/5 bg-white p-2 dark:border-white/10 dark:bg-ink">
          {more.map(({ href, key, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMoreOpen(false)}
              className={`flex min-h-11 items-center gap-3 rounded-card px-3 text-sm ${
                isActive(pathname, href)
                  ? 'bg-surface font-medium text-ink dark:bg-white/10 dark:text-white'
                  : 'text-muted'
              }`}
            >
              <Icon size={16} strokeWidth={1.5} aria-hidden />
              {t(key)}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}
            className="flex min-h-11 w-full items-center gap-3 rounded-card px-3 text-sm text-muted sm:hidden"
          >
            <Languages size={16} strokeWidth={1.5} aria-hidden />
            {t('common.switchLang')}: {t('common.otherLang')}
          </button>
          <LogoutLink className="min-h-11 gap-3" />
        </div>
      )}
      <div className="flex">
        {primary.map(({ href, key, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              onClick={() => setMoreOpen(false)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-11 flex-auto flex-col items-center justify-center gap-0.5 whitespace-nowrap px-1 py-1.5 text-xs ${
                active ? 'font-medium text-ink dark:text-white' : 'text-muted'
              }`}
            >
              <Icon size={16} strokeWidth={1.5} aria-hidden />
              {t(key)}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          className={`flex min-h-11 flex-auto flex-col items-center justify-center gap-0.5 whitespace-nowrap px-1 py-1.5 text-xs ${
            moreActive || moreOpen ? 'font-medium text-ink dark:text-white' : 'text-muted'
          }`}
        >
          <MoreHorizontal size={16} strokeWidth={1.5} aria-hidden />
          {t('nav.more')}
        </button>
      </div>
    </nav>
  );
}
