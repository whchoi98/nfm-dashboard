'use client';

import { useCallback, useState } from 'react';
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

export default function AppShell({ children, initialLang }: {
  children: React.ReactNode;
  initialLang: Lang;
}) {
  const pathname = usePathname();
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const openQuickJump = useCallback(() => setQuickJumpOpen(true), []);
  const closeQuickJump = useCallback(() => setQuickJumpOpen(false), []);
  // /login is unauthenticated: /api/search and /api/ai calls would just 401 there.
  const signedIn = pathname !== '/login';

  // /chat-popup is a standalone window (popup / iframe): no shell chrome and
  // no FloatingChat (it would recurse into itself).
  if (pathname === '/chat-popup') {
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
          <div className="flex min-h-screen">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <Topbar onOpenQuickJump={signedIn ? openQuickJump : undefined} />
              <main className="w-full flex-1 p-4 pb-20 lg:pb-4">{children}</main>
            </div>
            <MobileTabs />
            {signedIn && <FloatingChat />}
            {signedIn && (
              <QuickJump open={quickJumpOpen} onOpen={openQuickJump} onClose={closeQuickJump} />
            )}
          </div>
        </ZtdProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}
