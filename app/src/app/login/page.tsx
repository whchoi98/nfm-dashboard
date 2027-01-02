'use client';

// /login: shown without the app shell (AppShell), because nothing can be opened before the login.
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import BrandMark from '@/components/layout/BrandMark';
import DisplayButtons from '@/components/layout/DisplayButtons';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { returnPath, withNext } from '@/lib/return-path';
import FlowBackdrop from './FlowBackdrop';
import styles from './login.module.css';

function LoginError() {
  const { t } = useLanguage();
  if (useSearchParams().get('error') !== '1') return null;
  return (
    <p role="alert" className="mt-5 flex items-start justify-center gap-2 rounded-lg bg-[var(--ui-alert)]/10 p-3 text-left text-sm text-[var(--ui-alert)]">
      <TriangleAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
      {t('auth.loginError')}
    </p>
  );
}

function LoginLink({ next = '/' }: { next?: string }) {
  const { t } = useLanguage();
  return (
    <a
      href={withNext('/api/auth/login', next)}
      className="ui-action mt-8 flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold"
    >
      {t('auth.login')}
      <ArrowRight size={18} aria-hidden />
    </a>
  );
}

/** The address is only known in the browser: the page itself is built once for everybody. */
function LoginLinkWithTarget() {
  return <LoginLink next={returnPath(useSearchParams().get('next'))} />;
}

export default function LoginPage() {
  const { t } = useLanguage();
  return (
    <main className={`${styles.login} relative flex min-h-dvh items-center justify-center overflow-hidden px-5 py-20`}>
      <FlowBackdrop />
      <div className="absolute right-5 top-5 flex gap-1">
        <DisplayButtons />
      </div>
      <div className={styles.panel}>
        <BrandMark size={56} />
        <h1 className="mt-5 text-2xl font-bold tracking-tight sm:text-3xl">NFM Dashboard</h1>
        <p className="mt-3 text-pretty break-keep text-sm leading-6 text-muted">{t('auth.intro')}</p>
        <Suspense>
          <LoginError />
        </Suspense>
        <Suspense fallback={<LoginLink />}>
          <LoginLinkWithTarget />
        </Suspense>
      </div>
    </main>
  );
}
