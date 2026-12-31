'use client';

// /login: shown without the app shell (AppShell), because nothing can be opened before the login.
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { LogIn, TriangleAlert } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';

function LoginError() {
  const { t } = useLanguage();
  if (useSearchParams().get('error') !== '1') return null;
  return (
    <p role="alert" className="mt-4 flex items-start justify-center gap-2 text-sm">
      <TriangleAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
      {t('auth.loginError')}
    </p>
  );
}

export default function LoginPage() {
  const { t } = useLanguage();
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="ui-card w-full max-w-sm text-center">
        <h1 className="text-lg font-semibold">NFM Dashboard</h1>
        <p className="mt-1 text-sm text-muted">{t('auth.intro')}</p>
        <Suspense>
          <LoginError />
        </Suspense>
        <a
          href="/api/auth/login"
          className="mt-6 flex min-h-10 items-center justify-center gap-2 rounded-lg bg-ink px-4 text-sm font-medium text-white hover:opacity-90 dark:bg-white dark:text-ink"
        >
          <LogIn size={16} strokeWidth={1.5} aria-hidden />
          {t('auth.login')}
        </a>
      </div>
    </main>
  );
}
