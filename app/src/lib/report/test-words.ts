// For the tests: t() of the app without React.
import type { Lang } from '../i18n/lang';
import en from '../i18n/translations/en.json';
import ko from '../i18n/translations/ko.json';
import type { Translate } from './text';

const dict: Record<Lang, Record<string, string>> = { ko, en };
export const tOf = (lang: Lang): Translate => (key, params = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), dict[lang][key] ?? `MISSING ${key}`);
