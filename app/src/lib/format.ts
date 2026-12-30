// Number formatting helpers shared by all dashboard pages.
// formatBytes uses decimal (SI) units: 1 KB = 1000 B (network transfer convention).

/** 1 significant decimal, trailing ".0" dropped: 1.53 → "1.5", 2.04 → "2". */
function trim1(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

export function formatBytes(n: number): string {
  if (!Number.isFinite(n)) return '—';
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
  if (!Number.isFinite(n)) return '—';
  const neg = n < 0 ? '-' : '';
  const v = Math.abs(n);
  if (v < 1000) return `${neg}${Math.round(v).toLocaleString('en-US')}`;
  if (v < 1_000_000) return `${neg}${trim1(v / 1000)}K`;
  if (v < 1_000_000_000) return `${neg}${trim1(v / 1_000_000)}M`;
  return `${neg}${trim1(v / 1_000_000_000)}B`;
}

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
  if (!Number.isFinite(n)) return '—';
  const neg = n < 0 ? '-' : '';
  const v = Math.abs(n);
  if (v < 1000) return `${neg}${Math.round(v)} µs`;
  if (v < 1_000_000) return `${neg}${trim1(v / 1000)} ms`;
  return `${neg}${trim1(v / 1_000_000)} s`;
}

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

/** HH:mm in the browser's time zone. */
export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Month and day in the browser's time zone: "12. 30." or "Dec 30". */
export const shortDate = (iso: string, lang: 'ko' | 'en') =>
  new Date(iso).toLocaleDateString(lang, { month: lang === 'ko' ? 'numeric' : 'short', day: 'numeric' });

/** An entity or path label for the screen: the `unknown` end of it becomes a word, the label itself stays the key. */
export function entityLabel(label: string, t: (key: string) => string): string {
  return label.split(/( → | ↔ )/).map((part) => (part === 'unknown' ? t('status.unknown') : part)).join('');
}
