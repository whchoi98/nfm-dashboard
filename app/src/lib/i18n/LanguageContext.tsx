'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import ko from './translations/ko.json';
import en from './translations/en.json';
import { formatParam } from '../format';
import { LANG_COOKIE, langCookie, type Lang } from './lang';

const dict: Record<Lang, Record<string, string>> = { ko, en };
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void;
  t: (k: string, p?: Record<string, string | number>) => string } | null>(null);

const syncHtmlLang = (l: Lang) => {
  if (typeof document !== 'undefined') document.documentElement.lang = l;
};

/** The language the user chose earlier, moving a localStorage-only choice into the cookie. */
function savedLang(): Lang | null {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith(`${LANG_COOKIE}=`))?.split('=')[1];
  if (cookie === 'ko' || cookie === 'en') return cookie;
  // Storage access throws when the browser blocks site data; that counts as nothing saved.
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LANG_COOKIE);
  } catch {
    return null;
  }
  if (stored !== 'ko' && stored !== 'en') return null;
  document.cookie = langCookie(stored);
  return stored;
}

export function LanguageProvider({ children, initialLang = 'ko' }: {
  children: React.ReactNode;
  /** Language the server rendered with, so the first client render matches it. */
  initialLang?: Lang;
}) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  useEffect(() => {
    const effective = savedLang() ?? initialLang;
    setLangState(effective);
    syncHtmlLang(effective);
  }, [initialLang]);
  const setLang = (l: Lang) => {
    setLangState(l);
    document.cookie = langCookie(l);
    // Also kept in localStorage so a rollback to the previous version keeps the choice.
    try {
      localStorage.setItem(LANG_COOKIE, l);
    } catch {
      // Blocked storage: the cookie alone carries the choice.
    }
    syncHtmlLang(l);
  };
  const t = (k: string, p?: Record<string, string | number>) => {
    let s = dict[lang][k] ?? k;
    for (const [key, v] of Object.entries(p ?? {})) {
      s = s.replaceAll(`{${key}}`, () => (typeof v === 'number' ? formatParam(v, lang) : String(v)));
    }
    return s;
  };
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}
export function useLanguage() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLanguage outside provider');
  return v;
}
