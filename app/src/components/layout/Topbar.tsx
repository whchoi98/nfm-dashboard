'use client';

import { useRouter } from 'next/navigation';
import { Moon, RotateCw, Sun } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';

export default function Topbar() {
  const router = useRouter();
  const { lang, setLang, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  return (
    <header
      data-testid="topbar"
      className="sticky top-0 z-40 flex h-14 shrink-0 items-center border-b border-black/5 bg-white px-4 dark:border-white/10 dark:bg-ink"
    >
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => router.refresh()}
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <RotateCw size={16} strokeWidth={1.5} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}
          title={t('common.switchLang')}
          aria-label={t('common.switchLang')}
          className="flex h-11 min-w-11 items-center justify-center rounded-card px-2 text-xs font-semibold text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:min-w-9 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
        >
          {lang === 'ko' ? 'ko' : 'EN'}
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          title={t('common.toggleTheme')}
          aria-label={t('common.toggleTheme')}
          className="flex h-11 w-11 items-center justify-center rounded-card text-ink/60 hover:bg-surface hover:text-ink lg:h-9 lg:w-9 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
        >
          {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} aria-hidden /> : <Moon size={16} strokeWidth={1.5} aria-hidden />}
        </button>
      </div>
    </header>
  );
}
