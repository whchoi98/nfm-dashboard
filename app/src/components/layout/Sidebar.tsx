'use client';
// Folded entries keep the same destinations and accessible names.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { menuCookie } from '@/lib/menu-state';
import BrandMark from './BrandMark';
import LogoutLink from './LogoutLink';
import { NAV_GROUPS, isActive } from './nav';

const quietCls = 'hover:bg-[var(--ui-hover)] hover:text-[var(--ui-accent)]';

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
      className={`hidden lg:sticky lg:top-0 lg:h-dvh lg:flex lg:flex-shrink-0 lg:flex-col lg:border-r lg:border-[var(--ui-border)] lg:bg-[var(--ui-card)] ${folded ? 'lg:w-16' : 'lg:w-56'}`}
    >
      <a href="#main-content" className="ui-action sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-lg focus:p-2">
        {t('nav.skip')}
      </a>
      <div className={`flex h-14 shrink-0 items-center border-b border-[var(--ui-border)] ${folded ? 'justify-center' : 'px-5'}`}>
        <Link href="/" aria-label={folded ? 'NFM Dashboard' : undefined} className="flex items-center gap-2.5">
          <BrandMark />
          {folded ? null : <span className="text-base font-bold">NFM Dashboard</span>}
        </Link>
      </div>

      <nav aria-label={t('nav.main')} id="main-menu" className={`min-h-0 flex-1 overflow-y-auto py-3 ${folded ? 'px-2' : 'px-3'}`}>
        {NAV_GROUPS.map((group, i) => (
          <div key={group.key} className={folded ? (i ? 'mt-1 border-t border-black/5 pt-1 dark:border-white/10' : '') : 'mb-2.5 last:mb-0'}>
            {folded ? null : (
              <div className="mb-1 px-3 text-xs font-semibold text-muted">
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
                  className={`flex h-[clamp(1.875rem,calc((100dvh-18.75rem)/20),2.5rem)] items-center rounded-lg text-sm transition-colors ${folded ? 'justify-center' : 'gap-3 px-3'} ${
                    active
                      ? 'bg-[var(--ui-selected)] font-semibold text-[var(--ui-accent)]'
                      : `text-secondary ${quietCls}`
                  }`}
                >
                  <Icon size={17} strokeWidth={active ? 2 : 1.7} className="shrink-0" aria-hidden />
                  {folded ? null : t(key)}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={`flex border-t border-[var(--ui-border)] p-2 ${folded ? 'flex-col' : 'items-center justify-between'}`}>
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
