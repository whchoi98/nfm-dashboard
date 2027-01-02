'use client';
// The menu on the left. All entries fit a screen of 900px; it folds to the icons, whose names then come
// with the pointer and for screen readers.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { menuCookie } from '@/lib/menu-state';
import LogoutLink from './LogoutLink';
import { NAV_GROUPS, isActive } from './nav';

const quietCls = 'hover:bg-surface/60 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white';

export default function Sidebar({ initialFolded = false }: { initialFolded?: boolean }) {
  const pathname = usePathname();
  const { t } = useLanguage();
  const [folded, setFolded] = useState(initialFolded);
  const current = useRef<HTMLAnchorElement>(null);
  // On a low screen the end of the menu is below its edge.
  useEffect(() => { current.current?.scrollIntoView?.({ block: 'nearest' }); }, [pathname]);

  const toggle = () => {
    document.cookie = menuCookie(!folded);
    setFolded(!folded);
  };
  const Fold = folded ? PanelLeftOpen : PanelLeftClose;
  const foldText = t(folded ? 'nav.unfold' : 'nav.fold');

  return (
    <aside
      data-testid="sidebar"
      className={`hidden lg:sticky lg:top-0 lg:h-dvh lg:flex lg:flex-shrink-0 lg:flex-col lg:border-r lg:border-black/5 lg:bg-white lg:dark:border-white/10 lg:dark:bg-ink ${folded ? 'lg:w-14' : 'lg:w-60'}`}
    >
      <div className={`flex h-14 shrink-0 items-center border-b border-black/5 dark:border-white/10 ${folded ? 'justify-center' : 'px-4'}`}>
        <Link href="/" aria-label={folded ? 'NFM Dashboard' : undefined} className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accentLav text-xs font-semibold text-ink">
            N
          </span>
          {folded ? null : <span className="text-sm font-semibold text-ink dark:text-white">NFM Dashboard</span>}
        </Link>
      </div>

      <nav id="main-menu" className={`min-h-0 flex-1 overflow-y-auto py-2 ${folded ? 'px-2' : 'px-3'}`}>
        {NAV_GROUPS.map((group, i) => (
          <div key={group.key} className={folded ? (i ? 'mt-1 border-t border-black/5 pt-1 dark:border-white/10' : '') : 'mb-2.5 last:mb-0'}>
            {folded ? null : (
              <div className="mb-0.5 px-3 text-xs font-semibold text-muted">
                {t(group.labelKey)}
              </div>
            )}
            {group.items.map(({ href, key, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  ref={active ? current : undefined}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  {...(folded ? { 'aria-label': t(key), title: t(key) } : {})}
                  className={`flex h-7.5 items-center rounded-lg text-sm transition-colors ${folded ? 'justify-center' : 'gap-2.5 px-3'} ${
                    active
                      ? 'bg-surface font-medium text-ink dark:bg-white/10 dark:text-white'
                      : `text-muted ${quietCls}`
                  }`}
                >
                  <Icon size={16} strokeWidth={1.5} aria-hidden />
                  {folded ? null : t(key)}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={`flex border-t border-black/5 p-2 dark:border-white/10 ${folded ? 'flex-col' : 'items-center justify-between'}`}>
        <LogoutLink iconOnly={folded} className={`h-8 ${folded ? 'justify-center' : 'gap-2.5'} ${quietCls}`} />
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!folded}
          aria-controls="main-menu"
          aria-label={foldText}
          title={foldText}
          className={`flex h-8 items-center justify-center rounded-lg text-muted ${folded ? '' : 'w-8'} ${quietCls}`}
        >
          <Fold size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
    </aside>
  );
}
