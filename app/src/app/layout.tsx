import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { cookies, headers } from 'next/headers';
import AppShell from '@/components/layout/AppShell';
import RumProvider from '@/components/RumProvider';
import { LANG_COOKIE, resolveLang } from '@/lib/i18n/lang';
import './globals.css';

const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'NFM Dashboard',
  description: 'VPC Network Flow Monitoring Dashboard',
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
  const lang = resolveLang(
    (await cookies()).get(LANG_COOKIE)?.value,
    (await headers()).get('accept-language'),
  );

  return (
    <html lang={lang} suppressHydrationWarning className={`${inter.variable} antialiased`}>
      <body className="min-h-screen bg-white text-ink dark:bg-ink dark:text-white">
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <AppShell initialLang={lang}>{children}</AppShell>
        <RumProvider />
      </body>
    </html>
  );
}
