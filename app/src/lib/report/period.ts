// The periods of the report: closed calendar days in Korean time, as texts (2026-12-21).
// Used by the server and by the page, so nothing here reads a clock.

export type PeriodType = 'week' | 'month' | 'custom';
/** Korean days, both ends included. */
export interface Days { from: string; to: string; days: number }
export interface Period extends Days {
  type: PeriodType;
  /** What it is compared with; null when that would start before the archive. */
  prior: Days | null;
}

/** The first Korean day of which the archive has flows. */
export const ARCHIVE_START = '2026-07-12';
export const MAX_DAYS = 31;

const DAY_MS = 86_400_000;
const KOREA_MS = 9 * 3_600_000;
/** The collector and Firehose need some minutes; after an hour nothing of the day is still on its way. */
const CLOSE_MS = 3_600_000;

export class PeriodError extends Error {
  constructor(readonly code: 'format' | 'start' | 'length' | 'open' | 'archive') {
    super(`period: ${code}`);
    this.name = 'PeriodError';
  }
}

const dayText = (utcMs: number) => new Date(utcMs).toISOString().slice(0, 10);
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number) => dayText(utc(day) + n * DAY_MS);
const between = (from: string, to: string): Days => ({ from, to, days: (utc(to) - utc(from)) / DAY_MS + 1 });

/** Korean midnight of a day, in UTC milliseconds. */
export const startMs = (day: string) => utc(day) - KOREA_MS;

export const lastClosedDay = (now: number) => addDays(dayText(now - CLOSE_MS + KOREA_MS), -1);

const isMonday = (day: string) => new Date(utc(day)).getUTCDay() === 1;
const isFirst = (day: string) => day.endsWith('-01');
const mondayOf = (day: string) => addDays(day, -((new Date(utc(day)).getUTCDay() + 6) % 7));
const firstOf = (day: string) => `${day.slice(0, 7)}-01`;

const weekFrom = (monday: string) => between(monday, addDays(monday, 6));
const monthFrom = (first: string) => between(first, addDays(firstOf(addDays(first, 31)), -1));

/** From the newest closed one back to the first that lies in the archive with all its days. */
function closed(newest: Days, before: (d: Days) => Days): Days[] {
  const list: Days[] = [];
  for (let d = newest; d.from >= ARCHIVE_START; d = before(d)) list.push(d);
  return list;
}

const weekBefore = (w: Days) => weekFrom(addDays(w.from, -7));
const monthBefore = (m: Days) => monthFrom(firstOf(addDays(m.from, -1)));

// The day after the last closed one starts a period that is not closed; the one before it is.
export const closedWeeks = (now: number) =>
  closed(weekBefore(weekFrom(mondayOf(addDays(lastClosedDay(now), 1)))), weekBefore);
export const closedMonths = (now: number) =>
  closed(monthBefore(monthFrom(firstOf(addDays(lastClosedDay(now), 1)))), monthBefore);

/** A day of a link that is closed already. */
function day(text: string | undefined, last: string): string {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new PeriodError('format');
  const ms = utc(text);
  if (Number.isNaN(ms) || dayText(ms) !== text) throw new PeriodError('format');
  if (text > last) throw new PeriodError('open');
  return text;
}

function chosen(from: string, to: string): Days {
  if (to < from) throw new PeriodError('format');
  const days = between(from, to);
  if (days.days > MAX_DAYS) throw new PeriodError('length');
  return days;
}

/** Chosen days cut to what a report can show: closed, in the archive, the last MAX_DAYS of them. null: nothing is left. */
export function closedDays(from: string, to: string, now: number): { from: string; to: string } | null {
  if (!from || !to || to < from) return null;
  const last = lastClosedDay(now);
  const end = to < last ? to : last;
  const first = [from, ARCHIVE_START, addDays(end, 1 - MAX_DAYS)].reduce((x, y) => (y > x ? y : x));
  return first <= end ? { from: first, to: end } : null;
}

/** The query of a report's link. */
export interface ReportQuery { type?: string; from?: string; to?: string; cluster?: string; ns?: string }
export const reportQuery = ({ period, cluster, namespace }: { period: Period; cluster: string | null; namespace: string | null }): ReportQuery => ({
  type: period.type, from: period.from, to: period.type === 'custom' ? period.to : undefined,
  cluster: cluster ?? undefined, ns: namespace ?? undefined,
});

/** The period of a link. Without `from` the last closed week or month; throws PeriodError. */
export function parsePeriod(q: { type?: string; from?: string; to?: string }, now: number): Period {
  const type = q.type ?? 'week';
  const last = lastClosedDay(now);
  let days: Days;
  let prior: Days;
  if (type === 'week') {
    const from = q.from === undefined ? closedWeeks(now)[0].from : day(q.from, last);
    if (!isMonday(from)) throw new PeriodError('start');
    days = weekFrom(from);
    prior = weekBefore(days);
  } else if (type === 'month') {
    const from = q.from === undefined ? closedMonths(now)[0].from : day(q.from, last);
    if (!isFirst(from)) throw new PeriodError('start');
    days = monthFrom(from);
    prior = monthBefore(days);
  } else if (type === 'custom') {
    days = chosen(day(q.from, last), day(q.to, last));
    prior = between(addDays(days.from, -days.days), addDays(days.from, -1));
  } else {
    throw new PeriodError('format');
  }
  if (days.from < ARCHIVE_START) throw new PeriodError('archive');
  if (days.to > last) throw new PeriodError('open');
  return { type, ...days, prior: prior.from < ARCHIVE_START ? null : prior };
}
