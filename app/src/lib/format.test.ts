import { describe, expect, it } from 'vitest';
import {
  calendarDay, calendarMonth, clockTime, formatBytes, formatCount, formatDate, formatDateTime, formatInteger, formatMicros, formatMillis,
  formatNumber, formatRate, formatUsd, formatUsdExact, koreanMinute, weekdayNames,
} from './format';
import type { Lang } from './i18n/lang';
import ko from './i18n/translations/ko.json';
import en from './i18n/translations/en.json';

const LANGS: Lang[] = ['ko', 'en'];
const dict: Record<Lang, Record<string, string>> = { ko, en };
const tOf = (lang: Lang) => (key: string) => dict[lang][key] ?? key;

// formatBytes uses decimal (SI, 1 KB = 1000 B) units — network transfer convention.
describe('formatBytes', () => {
  it('formats zero and sub-kilobyte values as bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(999)).toBe('999 B');
  });
  it('formats kilobytes with one decimal place', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1000)).toBe('1 KB');
    expect(formatBytes(10_500)).toBe('10.5 KB');
  });
  it('formats larger units', () => {
    expect(formatBytes(1_000_000)).toBe('1 MB');
    expect(formatBytes(2_340_000)).toBe('2.3 MB');
    expect(formatBytes(5_600_000_000)).toBe('5.6 GB');
    expect(formatBytes(1_200_000_000_000)).toBe('1.2 TB');
  });
  it('drops trailing .0', () => {
    expect(formatBytes(2000)).toBe('2 KB');
    expect(formatBytes(3_000_000)).toBe('3 MB');
  });
});

describe('formatCount', () => {
  it('keeps small numbers as-is with separators', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(42)).toBe('42');
    expect(formatCount(999)).toBe('999');
  });
  it('compacts thousands', () => {
    expect(formatCount(12_345)).toBe('12.3K');
    expect(formatCount(1000)).toBe('1K');
    expect(formatCount(7_265)).toBe('7.3K');
  });
  it('compacts millions and billions', () => {
    expect(formatCount(1_234_567)).toBe('1.2M');
    expect(formatCount(2_000_000_000)).toBe('2B');
  });
});

describe('formatMillis', () => {
  it('keeps decimals of short times, which whole numbers would show as 0 ms', () => {
    expect([0, 0.1365, 2, 9.994, 10, 41.6, 1800].map(formatMillis)).toEqual(['0.00 ms', '0.14 ms', '2.00 ms', '9.99 ms', '10 ms', '42 ms', '1800 ms']);
  });
});

describe('formatMicros', () => {
  it('formats sub-millisecond values in µs', () => {
    expect(formatMicros(0)).toBe('0 µs');
    expect(formatMicros(900)).toBe('900 µs');
  });
  it('formats milliseconds', () => {
    expect(formatMicros(1500)).toBe('1.5 ms');
    expect(formatMicros(1000)).toBe('1 ms');
    expect(formatMicros(250_000)).toBe('250 ms');
  });
  it('formats seconds', () => {
    expect(formatMicros(1_500_000)).toBe('1.5 s');
    expect(formatMicros(2_000_000)).toBe('2 s');
  });
});

describe('clockTime', () => {
  it('is HH:mm of the local time zone, also just after midnight', () => {
    expect(clockTime(new Date(2026, 11, 30, 0, 5).toISOString())).toBe('00:05');
    expect(clockTime(new Date(2026, 11, 30, 15, 45).toISOString())).toBe('15:45');
  });
  it('takes milliseconds too and says nothing about a time it does not have', () => {
    expect(clockTime(new Date(2026, 11, 30, 15, 45).getTime())).toBe('15:45');
    expect(clockTime(null)).toBe('—');
    expect(clockTime('not a time')).toBe('—');
  });
});

describe('formatDateTime and formatDate', () => {
  const at = new Date(2026, 11, 30, 15, 45, 10).toISOString();
  const night = new Date(2026, 0, 2, 0, 5).toISOString();

  it('follow the language that is passed, not the one of the browser', () => {
    expect(formatDateTime(at, 'ko')).toBe('2026. 12. 30. 15:45');
    expect(formatDateTime(at, 'en')).toBe('Dec 30, 2026, 15:45');
    expect(formatDate(at, 'ko')).toBe('2026. 12. 30.');
    expect(formatDate(at, 'en')).toBe('Dec 30, 2026');
  });
  it('start the day at 00, without AM and PM', () => {
    expect(formatDateTime(night, 'ko')).toBe('2026. 1. 2. 00:05');
    expect(formatDateTime(night, 'en')).toBe('Jan 2, 2026, 00:05');
  });
  it('can name the time zone, for a text that is read somewhere else', () => {
    for (const lang of LANGS) {
      const plain = formatDateTime(at, lang);
      const zoned = formatDateTime(at, lang, { zone: true });
      expect(zoned.startsWith(`${plain} `), zoned).toBe(true);
      expect(zoned.length).toBeGreaterThan(plain.length + 1);
    }
  });
  it('show a dash for a missing or broken time', () => {
    for (const lang of LANGS) {
      expect(formatDateTime(null, lang)).toBe('—');
      expect(formatDateTime(undefined, lang)).toBe('—');
      expect(formatDateTime('not a time', lang)).toBe('—');
      expect(formatDate(null, lang)).toBe('—');
      expect(formatDate('not a time', lang)).toBe('—');
    }
  });
});

it('weekdayNames starts with Sunday, in the language that is passed', () => {
  expect(weekdayNames('ko')).toEqual(['일', '월', '화', '수', '목', '금', '토']);
  expect(weekdayNames('en')).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
});

describe('formatInteger', () => {
  it.each(LANGS)('separates thousands and drops the fraction (%s)', (lang) => {
    expect(formatInteger(0, lang)).toBe('0');
    expect(formatInteger(999, lang)).toBe('999');
    expect(formatInteger(15_552, lang)).toBe('15,552');
    expect(formatInteger(1_234_567.8, lang)).toBe('1,234,568');
    expect(formatInteger(-1_234.4, lang)).toBe('-1,234');
    expect(formatInteger(0.004, lang)).toBe('0');
    expect(formatInteger(-0.004, lang)).toBe('0');
  });
  it('shows a dash for a missing number', () => {
    expect(formatInteger(null, 'ko')).toBe('—');
    expect(formatInteger(Number.NaN, 'en')).toBe('—');
  });
});

describe('formatNumber and formatRate', () => {
  it('keep one decimal and separate thousands', () => {
    expect(formatNumber(15_552.6)).toBe('15,552.6');
    expect(formatNumber(12)).toBe('12.0');
    expect(formatRate(5_025.31)).toBe('5,025.3/GB');
    expect(formatRate(0)).toBe('0.0/GB');
    expect(formatRate(0.004)).toBe('0.0/GB');
    expect(formatRate(1_234_567.8)).toBe('1,234,567.8/GB');
    expect(formatRate(-5)).toBe('-5.0/GB');
    expect(formatRate(-0.004)).toBe('0.0/GB');
  });
  it('take the number of decimals', () => {
    expect(formatNumber(1_234.567, 2)).toBe('1,234.57');
    expect(formatNumber(1_234.567, 0)).toBe('1,235');
  });
  it('show a dash for a missing number, without a unit', () => {
    expect(formatNumber(null)).toBe('—');
    expect(formatRate(null)).toBe('—');
    expect(formatRate(Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('formatUsd', () => {
  it.each(LANGS)('shows cents with separators, and zero without cents (%s)', (lang) => {
    const t = tOf(lang);
    expect(formatUsd(0, t)).toBe('$0');
    expect(formatUsd(0.01, t)).toBe('$0.01');
    expect(formatUsd(5, t)).toBe('$5.00');
    expect(formatUsd(1_234_567.8, t)).toBe('$1,234,567.80');
    expect(formatUsd(-5, t)).toBe('-$5.00');
    expect(formatUsd(-0.004, t)).toBe('$0');
  });
  it('says in words that a cost is below one cent', () => {
    expect(formatUsd(0.004, tOf('ko'))).toBe('0.01달러 미만');
    expect(formatUsd(0.0099, tOf('ko'))).toBe('0.01달러 미만');
    expect(formatUsd(0.004, tOf('en'))).toBe('less than $0.01');
  });
  it('shows a dash for a missing cost', () => {
    expect(formatUsd(null, tOf('ko'))).toBe('—');
    expect(formatUsd(Number.NaN, tOf('en'))).toBe('—');
  });
});

it('formatUsdExact keeps the ticks of a chart apart below one cent', () => {
  expect([0, 0.0015, 0.003, 0.0045, 0.006].map(formatUsdExact)).toEqual(['$0', '$0.0015', '$0.003', '$0.0045', '$0.006']);
  expect(formatUsdExact(0.000023)).toBe('$0.000023');
  expect(formatUsdExact(1_234.5)).toBe('$1,234.50');
});

describe('days and times of the report', () => {
  it('writes a calendar day as that day, wherever the browser is', () => {
    expect(calendarDay('2026-12-21', 'ko')).toBe('12. 21.');
    expect(calendarDay('2026-12-21', 'en')).toBe('Dec 21');
    expect(calendarDay('2026-12-21', 'ko', { year: true })).toBe('2026. 12. 21.');
    expect(calendarDay('2026-12-21', 'en', { year: true })).toBe('Dec 21, 2026');
    expect(calendarDay('', 'ko')).toBe('—');
  });

  it('names a month', () => {
    expect(calendarMonth('2026-11-01', 'ko')).toBe('2026년 11월');
    expect(calendarMonth('2026-11-01', 'en')).toBe('November 2026');
  });

  it('writes a time in Korean time when asked to', () => {
    const at = Date.parse('2026-11-30T14:55:00Z');
    expect(formatDateTime(at, 'ko', { korea: true })).toBe('2026. 11. 30. 23:55');
    expect(formatDateTime(at, 'en', { korea: true })).toBe('Nov 30, 2026, 23:55');
  });
});

describe('koreanMinute', () => {
  it('writes Korean time that sorts, for messages and logs', () => {
    expect(koreanMinute('2026-12-31T04:05:59Z')).toBe('2026-12-31 13:05');
    expect(koreanMinute('2026-12-31T15:00:00Z')).toBe('2027-01-01 00:00');
    expect(koreanMinute(null)).toBe('—');
  });
});
