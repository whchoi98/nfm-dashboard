'use client';

import { useMemo } from 'react';
import { ThemeProvider } from 'ztd-charts';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';
import { ztdTheme } from './theme';

/** Hands the app's theme and language to every ztd-charts chart below. */
export default function ZtdProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  const { lang } = useLanguage();
  const chartTheme = useMemo(() => ztdTheme(theme), [theme]);
  return (
    <ThemeProvider theme={chartTheme} locale={lang === 'ko' ? 'ko-KR' : 'en-US'}>
      {children}
    </ThemeProvider>
  );
}
