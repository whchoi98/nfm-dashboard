'use client';

// Language and theme, for the top bar and for the page before the login.
import { Moon, Sun } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';

const LOOK = 'flex h-11 items-center justify-center rounded-card text-muted hover:bg-surface hover:text-ink lg:h-9 dark:hover:bg-white/10 dark:hover:text-white';

/** `languageInMenu`: on a phone the menu has the language instead (MobileTabs), for lack of room. */
export default function DisplayButtons({ languageInMenu = false }: { languageInMenu?: boolean }) {
  const { lang, setLang, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  return (
    <>
      <button
        type="button"
        onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}
        title={t('common.switchLang')}
        aria-label={t('common.switchLang')}
        className={`${LOOK} min-w-11 px-2 text-xs font-semibold lg:min-w-9 ${languageInMenu ? 'max-sm:hidden' : ''}`}
      >
        {lang === 'ko' ? 'ko' : 'EN'}
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        title={t('common.toggleTheme')}
        aria-label={t('common.toggleTheme')}
        className={`${LOOK} w-11 lg:w-9`}
      >
        {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} aria-hidden /> : <Moon size={16} strokeWidth={1.5} aria-hidden />}
      </button>
    </>
  );
}
