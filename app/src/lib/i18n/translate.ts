// The texts without React, for the server as well (what the model reads of the figures).
import { formatParam } from '../format';
import type { Lang } from './lang';
import en from './translations/en.json';
import ko from './translations/ko.json';

export type T = (key: string, params?: Record<string, string | number>) => string;

const dict: Record<Lang, Record<string, string>> = { ko, en };

/**
 * A missing key reads as the key itself. Numbers get thousands separators, and `{n|word|words}` is
 * the first word for 1 and the second for every other number.
 */
export function translate(lang: Lang, key: string, params: Record<string, string | number> = {}): string {
  let text = dict[lang][key] ?? key;
  for (const [name, v] of Object.entries(params)) {
    text = text
      .replaceAll(new RegExp(`\\{${name}\\|([^|}]*)\\|([^}]*)\\}`, 'g'), (_, one: string, more: string) => (String(v) === '1' ? one : more))
      .replaceAll(`{${name}}`, () => (typeof v === 'number' ? formatParam(v, lang) : String(v)));
  }
  return text;
}

export const translator = (lang: Lang): T => (key, params) => translate(lang, key, params);
