import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import { ClusterProvider } from '@/components/ClusterContext';
import AppShell from '@/components/layout/AppShell';
import RumProvider from '@/components/RumProvider';
import ServiceWorker from '@/components/ServiceWorker';
import { LANG_COOKIE, resolveLang } from '@/lib/i18n/lang';
import { isFolded, MENU_COOKIE } from '@/lib/menu-state';
import { clusterNames } from '@/lib/monitors';
import { nanumSquare } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: 'NFM Dashboard',
  description: 'VPC Network Flow Monitoring Dashboard',
  appleWebApp: { title: 'NFM', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

// Applies the saved theme, or the OS theme when nothing is saved, before hydration
// to avoid a flash of wrong theme.
const themeInitScript = `try{var s=null;try{s=localStorage.getItem('nfm-theme')}catch(e){}if(s==='dark'||(s!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const saved = await cookies();
  const lang = resolveLang(
    saved.get(LANG_COOKIE)?.value,
    (await headers()).get('accept-language'),
  );

  return (
    <html lang={lang} suppressHydrationWarning className={`${nanumSquare.variable} antialiased`}>
      <body className="min-h-screen bg-white text-ink dark:bg-ink dark:text-white">
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <ClusterProvider clusters={clusterNames(process.env.MONITORS)}>
          <AppShell initialLang={lang} initialMenuFolded={isFolded(saved.get(MENU_COOKIE)?.value)}>{children}</AppShell>
        </ClusterProvider>
        <RumProvider />
        <ServiceWorker />
      </body>
    </html>
  );
}
