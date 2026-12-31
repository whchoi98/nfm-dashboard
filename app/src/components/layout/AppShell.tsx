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

/** Nothing can be opened before the login, and the chat window would hold a chat button of its own. */
const WITHOUT_SHELL = ['/login', '/chat-popup'];

export default function AppShell({ children, initialLang }: {
  children: React.ReactNode;
  initialLang: Lang;
}) {
  const pathname = usePathname();
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const openQuickJump = useCallback(() => setQuickJumpOpen(true), []);
  const closeQuickJump = useCallback(() => setQuickJumpOpen(false), []);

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
          <div className="flex min-h-screen">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">
              <Topbar onOpenQuickJump={openQuickJump} />
              {/* The last row of a page ends 16px above the chat button (56px) and the tab bar. */}
              <main className="w-full flex-1 p-4 pb-[calc(var(--chat-button-bottom)+4.5rem)]">{children}</main>
            </div>
            <MobileTabs />
            <FloatingChat />
            <QuickJump open={quickJumpOpen} onOpen={openQuickJump} onClose={closeQuickJump} />
          </div>
        </ZtdProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}
