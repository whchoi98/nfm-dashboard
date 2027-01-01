// The one place that writes dates and numbers for the screen, reports and saved chats.
// They follow the language of the app; times are in the browser's time zone. The server
// does not know that zone, so a date may appear only after the first render in the
// browser (lib/i18n/server-render.test.tsx). A missing or broken value is a dash.
// formatBytes uses decimal (SI) units: 1 KB = 1000 B (network transfer convention).
import type { Lang } from './i18n/lang';

const DASH = '—';
type Amount = number | null | undefined;
type Time = string | number | null | undefined;
const isNumber = (n: Amount): n is number => n != null && Number.isFinite(n);

/** Kept, because a formatter is slow to create and a chart axis asks for the same one many times. */
const numberFormats = new Map<string, Intl.NumberFormat>();

function grouped(n: number, lang: Lang, options: Intl.NumberFormatOptions): string {
  const key = `${lang} ${JSON.stringify(options)}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(lang, options);
    numberFormats.set(key, format);
  }
  const text = format.format(n);
  // A small negative number rounds to "-0".
  return /[1-9]/.test(text) ? text : text.replace('-', '');
}

/** Whole numbers with thousands separators: 15552 → "15,552". */
export function formatInteger(n: Amount, lang: Lang): string {
  return isNumber(n) ? grouped(n, lang, { maximumFractionDigits: 0 }) : DASH;
}

/** A number inside a sentence: as it is, with thousands separators. t() writes its parameters with it. */
export function formatParam(n: number, lang: Lang): string {
  return isNumber(n) ? grouped(n, lang, { maximumFractionDigits: 20 }) : DASH;
}

/** A fixed number of decimals and thousands separators, the same in both languages: 15552.6 → "15,552.6". */
export function formatNumber(n: Amount, decimals = 1): string {
  return isNumber(n) ? grouped(n, 'en', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : DASH;
}

/** Events per GB: 5025.31 → "5,025.3/GB". Where the heading already says "per GB", use formatNumber. */
export function formatRate(perGb: Amount): string {
  return isNumber(perGb) ? `${formatNumber(perGb)}/GB` : DASH;
}

/** A cost: "$1,234.56", "$0", and in words when it is above zero but below one cent. */
export function formatUsd(n: Amount, t: (key: string) => string): string {
  if (!isNumber(n)) return DASH;
  if (n > 0 && n < 0.01) return t('format.usdBelowCent');
  const text = formatNumber(Math.abs(n), 2);
  if (text === '0.00') return '$0';
  return `${n < 0 ? '-' : ''}$${text}`;
}

/** A cost on a time chart. In words every tick below one cent would read the same, so two digits stay. */
export function formatUsdExact(n: number): string {
  if (n > 0 && n < 0.01) return `$${grouped(n, 'en', { maximumSignificantDigits: 2 })}`;
  return formatUsd(n, String);
}

/** 1 significant decimal, trailing ".0" dropped: 1.53 → "1.5", 2.04 → "2". */
function trim1(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

export function formatBytes(n: number): string {
  if (!Number.isFinite(n)) return DASH;
  const neg = n < 0 ? '-' : '';
  let v = Math.abs(n);
  let i = 0;
  while (v >= 1000 && i < BYTE_UNITS.length - 1) {
    v /= 1000;
    i++;
  }
  return `${neg}${i === 0 ? Math.round(v) : trim1(v)} ${BYTE_UNITS[i]}`;
}

/** Compact counts: 999 → "999", 12345 → "12.3K", 1234567 → "1.2M". */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return DASH;
  const neg = n < 0 ? '-' : '';
  const v = Math.abs(n);
  if (v < 1000) return `${neg}${Math.round(v)}`;
  if (v < 1_000_000) return `${neg}${trim1(v / 1000)}K`;
  if (v < 1_000_000_000) return `${neg}${trim1(v / 1_000_000)}M`;
  return `${neg}${trim1(v / 1_000_000_000)}B`;
}

/** From this rise on (more than ten times as much) a percentage is hard to read: write the factor. */
export const MANY_PERCENT = 1000;

/** What a rise in percent multiplies the previous value by, as a whole number: 51413.3 → 515. */
export const timesOf = (risePercent: number) => Math.round(risePercent / 100 + 1);

/** Format a value using the unit implied by its NFM metric name. */
export function formatMetricValue(
  metric: 'DATA_TRANSFERRED' | 'RETRANSMISSIONS' | 'TIMEOUTS' | 'ROUND_TRIP_TIME',
  v: number,
): string {
  if (metric === 'DATA_TRANSFERRED') return formatBytes(v);
  if (metric === 'ROUND_TRIP_TIME') return formatMicros(v);
  return formatCount(v);
}

/** Microseconds → human latency: 900 → "900 µs", 1500 → "1.5 ms", 1500000 → "1.5 s". */
export function formatMicros(n: number): string {
  if (!Number.isFinite(n)) return DASH;
  const neg = n < 0 ? '-' : '';
  const v = Math.abs(n);
  if (v < 1000) return `${neg}${Math.round(v)} µs`;
  if (v < 1_000_000) return `${neg}${trim1(v / 1000)} ms`;
  return `${neg}${trim1(v / 1_000_000)} s`;
}

/** DNS answers often take less than 1 ms, which whole numbers would show as 0 ms. */
export const formatMillis = (ms: number): string => `${ms < 9.995 ? ms.toFixed(2) : Math.round(ms)} ms`;

/** Relative time through the alerts.* keys ("just now" under a minute). */
export function timeAgo(ts: string, t: (k: string, p?: Record<string, string | number>) => string): string {
  const ms = Date.now() - Date.parse(ts);
  if (!Number.isFinite(ms) || ms < 60_000) return t('alerts.justNow');
  const min = Math.floor(ms / 60_000);
  if (min < 60) return t('alerts.minAgo', { min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('alerts.hourAgo', { h });
  return t('alerts.dayAgo', { d: Math.floor(h / 24) });
}

// h23 and not "AM/PM": 24 hours in both languages, starting at 00:00.
const HOURS_MINUTES = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;
const dayOf = (lang: Lang) => ({ month: lang === 'ko' ? 'numeric' : 'short', day: 'numeric' }) as const;

function timeText(at: Time, locale: string, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(at ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? DASH : date.toLocaleString(locale, options);
}

/** HH:mm, from an ISO text or milliseconds. */
export const clockTime = (at: Time) => timeText(at, 'en-GB', HOURS_MINUTES);

/** Month and day: "12. 30." or "Dec 30". */
export const shortDate = (at: Time, lang: Lang) => timeText(at, lang, dayOf(lang));

/** "2026. 12. 30." or "Dec 30, 2026". */
export const formatDate = (at: Time, lang: Lang) => timeText(at, lang, { year: 'numeric', ...dayOf(lang) });

/**
 * "2026. 12. 30. 15:45" or "Dec 30, 2026, 15:45". `zone` adds the time zone, for
 * a report or a saved chat that somebody reads in another place. `korea` writes
 * Korean time instead of the time zone of the browser.
 */
export const formatDateTime = (
  at: Time, lang: Lang, { zone = false, korea = false }: { zone?: boolean; korea?: boolean } = {},
) =>
  timeText(at, lang, {
    year: 'numeric', ...dayOf(lang), ...HOURS_MINUTES, ...(zone ? { timeZoneName: 'short' } : {}),
    ...(korea ? { timeZone: 'Asia/Seoul' } : {}),
  });

/** "2026-12-31 13:05" in Korean time, wherever it is written: messages to people and texts that are sorted. */
export const koreanMinute = (at: Time) =>
  // The Swedish way to write a date is the ISO one.
  timeText(at, 'sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', ...HOURS_MINUTES, timeZone: 'Asia/Seoul' });

/** A calendar day of the report ("2026-12-21"): "12. 21." or "Dec 21". The same day in every time zone. */
export const calendarDay = (day: string, lang: Lang, { year = false }: { year?: boolean } = {}) =>
  timeText(day, lang, { ...(year ? { year: 'numeric' } : {}), ...dayOf(lang), timeZone: 'UTC' });

/** The month of a calendar day: "2026년 11월" or "November 2026". */
export const calendarMonth = (day: string, lang: Lang) =>
  timeText(day, lang, { year: 'numeric', month: 'long', timeZone: 'UTC' });

/** Short names of the weekdays, Sunday first (the order of Date.getUTCDay). */
export const weekdayNames = (lang: Lang) =>
  // 2023-01-01 was a Sunday.
  Array.from({ length: 7 }, (_, day) => timeText(Date.UTC(2023, 0, 1 + day), lang, { weekday: 'short', timeZone: 'UTC' }));

/** An entity or path label for the screen: the `unknown` end of it becomes a word, the label itself stays the key. */
export function entityLabel(label: string, t: (key: string) => string): string {
  return label.split(/( → | ↔ )/).map((part) => (part === 'unknown' ? t('status.unknown') : part)).join('');
}
