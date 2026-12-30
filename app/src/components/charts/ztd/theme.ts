import { minimalDarkTheme, minimalLightTheme, type ChartTheme } from 'ztd-charts';
import { ZTD_OVERRIDES } from '@/lib/chart-tokens';
import type { Theme } from '@/lib/theme/ThemeContext';

export function ztdTheme(theme: Theme): ChartTheme {
  const base = theme === 'dark' ? minimalDarkTheme : minimalLightTheme;
  return { ...base, ...ZTD_OVERRIDES[theme], fontFamily: 'var(--font-sans)' };
}
