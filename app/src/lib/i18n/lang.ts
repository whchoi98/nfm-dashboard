// UI language selection, shared by the server layout and the client provider.
export type Lang = 'ko' | 'en';

export const LANG_COOKIE = 'nfm-lang';

const isLang = (v: string | null | undefined): v is Lang => v === 'ko' || v === 'en';

/** A saved cookie wins; otherwise Korean only when the browser's first language is Korean. */
export function resolveLang(cookie: string | undefined, acceptLanguage: string | null): Lang {
  if (isLang(cookie)) return cookie;
  return acceptLanguage?.toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

export function langCookie(lang: Lang): string {
  return `${LANG_COOKIE}=${lang}; Max-Age=31536000; Path=/; SameSite=Lax`;
}
