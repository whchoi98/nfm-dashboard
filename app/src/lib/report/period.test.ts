import { describe, expect, it } from 'vitest';
import {
  addDays, closedDays, closedMonths, closedWeeks, lastClosedDay, parsePeriod, PeriodError, startMs, type Period,
} from './period';

const NOW = Date.parse('2026-12-31T03:00:00Z'); // Thursday noon in Korea
const parse = (type?: string, from?: string, to?: string, now = NOW) => parsePeriod({ type, from, to }, now);
const span = (d: { from: string; to: string } | null) => (d ? `${d.from} ${d.to}` : null);
const codeOf = (run: () => Period) => {
  try {
    run();
    return 'no error';
  } catch (e) {
    return e instanceof PeriodError ? e.code : String(e);
  }
};

describe('Korean days', () => {
  it('start at 15:00 UTC of the day before', () => {
    expect(new Date(startMs('2026-12-21')).toISOString()).toBe('2026-12-20T15:00:00.000Z');
  });

  it('close one hour after midnight, when the last flows have arrived', () => {
    expect(lastClosedDay(Date.parse('2026-12-30T15:59:59Z'))).toBe('2026-12-29');
    expect(lastClosedDay(Date.parse('2026-12-30T16:00:00Z'))).toBe('2026-12-30');
  });

  it('are counted over the ends of months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('parsePeriod', () => {
  it('opens the last closed week, compared with the week before', () => {
    expect(parse()).toEqual({
      type: 'week', from: '2026-12-21', to: '2026-12-27', days: 7,
      prior: { from: '2026-12-14', to: '2026-12-20', days: 7 },
    });
  });

  it('takes a week over the new year once its Sunday is closed', () => {
    expect(span(parse(undefined, undefined, undefined, Date.parse('2027-01-03T15:30:00Z')))).toBe('2026-12-21 2026-12-27');
    expect(span(parse(undefined, undefined, undefined, Date.parse('2027-01-03T16:00:00Z')))).toBe('2026-12-28 2027-01-03');
  });

  it('a month is a calendar month, compared with the month before', () => {
    const november = parse('month', '2026-11-01');
    expect([span(november), november.days, span(november.prior), november.prior?.days])
      .toEqual(['2026-11-01 2026-11-30', 30, '2026-10-01 2026-10-31', 31]);
    expect(span(parse('month'))).toBe('2026-11-01 2026-11-30');
  });

  it('a chosen period is compared with as many days before it', () => {
    const chosen = parse('custom', '2026-12-01', '2026-12-10');
    expect([chosen.days, span(chosen.prior)]).toEqual([10, '2026-11-21 2026-11-30']);
    expect(parse('custom', '2026-12-30', '2026-12-30').days).toBe(1);
    expect(parse('custom', '2026-11-30', '2026-12-30').days).toBe(31);
  });

  it('has no prior period when that would start before the archive', () => {
    expect(parse('month', '2026-08-01').prior).toBeNull();
    expect(parse('week', '2026-07-13').prior).toBeNull();
    expect(span(parse('week', '2026-07-20').prior)).toBe('2026-07-13 2026-07-19');
  });

  it.each([
    ['type', 'format', () => parse('year', '2026-01-01')],
    ['a day that does not exist', 'format', () => parse('custom', '2026-02-30', '2026-03-01')],
    ['a quote', 'format', () => parse('week', "2026-12-21'")],
    ['a chosen period without an end', 'format', () => parse('custom', '2026-12-01')],
    ['a chosen period that ends before it starts', 'format', () => parse('custom', '2026-12-10', '2026-12-01')],
    ['a week that starts on a Tuesday', 'start', () => parse('week', '2026-12-22')],
    ['a month that starts on the second', 'start', () => parse('month', '2026-11-02')],
    ['32 days', 'length', () => parse('custom', '2026-11-29', '2026-12-30')],
    ['the running week', 'open', () => parse('week', '2026-12-28')],
    ['the running month', 'open', () => parse('month', '2026-12-01')],
    ['today', 'open', () => parse('custom', '2026-12-31', '2026-12-31')],
    ['the last week of the year 9999', 'open', () => parse('week', '9999-12-27')],
    ['the last month of the year 9999', 'open', () => parse('month', '9999-12-01')],
    ['days up to the year 9999', 'open', () => parse('custom', '2026-12-21', '9999-12-31')],
    ['a day before the archive', 'archive', () => parse('custom', '2026-07-11', '2026-07-15')],
  ])('refuses %s: %s', (_, code, run) => expect(codeOf(run)).toBe(code));
});

describe('the periods to choose from', () => {
  it('are the closed weeks, newest first, from the first whole week of the archive', () => {
    const weeks = closedWeeks(NOW);
    expect([weeks.length, span(weeks[0]), span(weeks.at(-1)!)]).toEqual([24, '2026-12-21 2026-12-27', '2026-07-13 2026-07-19']);
  });

  it('are the closed months of which the archive has every day', () => {
    expect(closedMonths(NOW).map((m) => m.from)).toEqual(['2026-11-01', '2026-10-01', '2026-09-01', '2026-08-01']);
  });

  it('are all accepted', () => {
    for (const w of closedWeeks(NOW)) expect(span(parse('week', w.from))).toBe(span(w));
    for (const m of closedMonths(NOW)) expect(span(parse('month', m.from))).toBe(span(m));
  });
});

describe('chosen days cut to what a report can show', () => {
  it.each([
    ['closed days stay', '2026-12-01', '2026-12-07', '2026-12-01 2026-12-07'],
    ['today is not closed', '2026-12-24', '2026-12-31', '2026-12-24 2026-12-30'],
    ['the last 31 days of a longer range', '2026-09-01', '2026-12-31', '2026-11-30 2026-12-30'],
    ['from the first day of the archive', '2026-07-01', '2026-07-20', '2026-07-12 2026-07-20'],
    ['only today', '2026-12-31', '2026-12-31', null],
    ['before the archive', '2026-06-01', '2026-07-01', null],
    ['turned around', '2026-12-07', '2026-12-01', null],
    ['not filled in', '', '', null],
  ])('%s', (_, from, to, want) => {
    const days = closedDays(from, to, NOW);
    expect(span(days)).toBe(want);
    if (days) expect(span(parse('custom', days.from, days.to))).toBe(want);
  });
});
