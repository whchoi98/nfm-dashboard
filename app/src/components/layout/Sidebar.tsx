'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import LogoutLink from './LogoutLink';
import { NAV_GROUPS, isActive } from './nav';

export default function Sidebar() {
  const pathname = usePathname();
  const { t } = useLanguage();
  const current = useRef<HTMLAnchorElement>(null);
  // On a low screen the end of the menu is below its edge.
  useEffect(() => { current.current?.scrollIntoView?.({ block: 'nearest' }); }, [pathname]);

  return (
    <aside
      data-testid="sidebar"
      className="hidden lg:sticky lg:top-0 lg:h-dvh lg:flex lg:w-60 lg:flex-shrink-0 lg:flex-col lg:border-r lg:border-black/5 lg:bg-white lg:dark:border-white/10 lg:dark:bg-ink"
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-black/5 px-4 dark:border-white/10">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accentLav text-xs font-semibold text-ink">
            N
          </span>
          <span className="text-sm font-semibold text-ink dark:text-white">NFM Dashboard</span>
        </Link>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto p-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.key} className="mb-4">
            <div className="mb-1 px-3 text-xs font-semibold text-muted">
              {t(group.labelKey)}
            </div>
            <div className="flex flex-col gap-0.5">
              {group.items.map(({ href, key, icon: Icon }) => {
                const active = isActive(pathname, href);
                return (
                  <Link
                    key={href}
                    ref={active ? current : undefined}
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={`flex items-center gap-2.5 rounded-card px-3 py-2 text-sm transition-colors ${
                      active
                        ? 'bg-surface font-medium text-ink dark:bg-white/10 dark:text-white'
                        : 'text-muted hover:bg-surface/60 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white'
                    }`}
                  >
                    <Icon size={16} strokeWidth={1.5} aria-hidden />
                    {t(key)}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-black/5 p-3 dark:border-white/10">
        <LogoutLink className="gap-2.5 py-2 hover:bg-surface/60 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white" />
      </div>
    </aside>
  );
}
