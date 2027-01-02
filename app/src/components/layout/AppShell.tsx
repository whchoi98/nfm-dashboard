'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import { ThemeProvider } from '@/lib/theme/ThemeContext';
import ZtdProvider from '@/components/charts/ztd/ZtdProvider';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import MobileTabs from './MobileTabs';
import QuickJump from './QuickJump';
import FloatingChat from '@/components/chat/FloatingChat';

/** Nothing can be opened before the login, and the chat window would hold a chat button of its own. */
const WITHOUT_SHELL = ['/login', '/chat-popup'];

/**
 * Starts a new page at its top. While a page loads it is short, so Next takes its top for visible and
 * does not scroll, and once the data makes it long the browser returns to the offset of the page before.
 */
function useTopOfNewPage(pathname: string) {
  const last = useRef(pathname);
  const wentBackTo = useRef<string | null>(null);
  useEffect(() => {
    const onPopState = () => { wentBackTo.current = window.location.pathname; };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  useLayoutEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    // Back and forward keep the place where the reader was.
    if (wentBackTo.current !== pathname) window.scrollTo(0, 0);
    wentBackTo.current = null;
  }, [pathname]);
}

export default function AppShell({ children, initialLang, initialMenuFolded = false }: {
  children: React.ReactNode;
  initialLang: Lang;
  initialMenuFolded?: boolean;
}) {
  const pathname = usePathname();
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const chatButton = useRef<HTMLButtonElement>(null);
  const openQuickJump = useCallback(() => setQuickJumpOpen(true), []);
  const closeQuickJump = useCallback(() => setQuickJumpOpen(false), []);
  useTopOfNewPage(pathname);

  // The path is known on the server too, so the menu does not appear and go away again.
  if (WITHOUT_SHELL.includes(pathname)) {
    return (
      <LanguageProvider initialLang={initialLang}>
        <ThemeProvider>
          <ZtdProvider>{children}</ZtdProvider>
        </ThemeProvider>
      </LanguageProvider>
    );
  }

  return (
    <LanguageProvider initialLang={initialLang}>
      <ThemeProvider>
        <ZtdProvider>
          <div className="flex min-h-screen bg-[var(--ui-canvas)] text-[var(--ui-title)]">
            <Sidebar initialFolded={initialMenuFolded} />
            <div className="flex min-w-0 flex-1 flex-col">
              <Topbar onOpenQuickJump={openQuickJump} chatButton={chatButton} />
              {/* On a phone the last row of a page ends above the tab bar. */}
              <main id="main-content" tabIndex={-1} className="w-full flex-1 p-4 sm:px-6 sm:pt-6 xl:px-8 focus:outline-none pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-6">{children}</main>
            </div>
            <MobileTabs />
            <FloatingChat button={chatButton} />
            <QuickJump open={quickJumpOpen} onOpen={openQuickJump} onClose={closeQuickJump} />
          </div>
        </ZtdProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}
