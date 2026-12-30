'use client';

import { usePathname } from 'next/navigation';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import type { Lang } from '@/lib/i18n/lang';
import { ThemeProvider } from '@/lib/theme/ThemeContext';
import ZtdProvider from '@/components/charts/ztd/ZtdProvider';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import MobileTabs from './MobileTabs';
import FloatingChat from '@/components/chat/FloatingChat';

export default function AppShell({ children, initialLang }: {
  children: React.ReactNode;
  initialLang: Lang;
}) {
  const pathname = usePathname();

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
              <Topbar />
              <main className="w-full flex-1 p-4 pb-20 lg:pb-4">{children}</main>
            </div>
            <MobileTabs />
            {/* /login is unauthenticated — /api/ai calls would just 401 there. */}
            {pathname !== '/login' && <FloatingChat />}
          </div>
        </ZtdProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}
