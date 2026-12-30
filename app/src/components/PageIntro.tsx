'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';

/** One plain sentence under the page title: what this page shows (pageintro.<page>). */
export default function PageIntro({ page }: { page: string }) {
  const { t } = useLanguage();
  return (
    <p data-testid="page-intro" data-page={page} className="text-sm text-ink/60 dark:text-white/60">
      {t(`pageintro.${page}`)}
    </p>
  );
}
