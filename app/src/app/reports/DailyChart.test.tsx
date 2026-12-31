import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { report } from '@/lib/report/fixture';
import type { Counts, Daily } from '@/lib/report/types';
import DailyChart from './DailyChart';

afterEach(cleanup);
const show = (days: Daily['days']) => render(
  <LanguageProvider initialLang="ko">
    <DailyChart title="일별 전송량" days={days} value={(c: Counts) => c.bytes} format={(n) => `${n / 1e9} GB`} />
  </LanguageProvider>,
);
const month = (n: number, m: string, value: (d: number) => number | null) => Array.from({ length: n }, (_, i) => {
  const bytes = value(i + 1);
  return { day: `2026-${m}-${String(i + 1).padStart(2, '0')}`, counts: bytes === null ? null : { bytes, retransmissions: 0, timeouts: 0 } };
});
const heights = () => screen.getAllByTestId('bar').map((b) => b.style.height);

describe('the chart per day', () => {
  it('writes the value of every day of a week and says where data is missing', () => {
    show(report().daily!.days);
    // 1, 2, 3, nothing, 5, 6 and 7 GB; the prior week had 3 GB a day.
    expect(heights()).toEqual([1, 2, 3, 5, 6, 7].map((n) => `${(n / 7) * 100}%`));
    expect(screen.getAllByTestId('prior')).toHaveLength(7);
    expect(screen.getByRole('img', { name: '일별 전송량' }).textContent).toContain('7 GB');
    expect(screen.getByText('데이터 없음')).toBeTruthy();
    expect(screen.getByText('12. 24.')).toBeTruthy();
  });

  it('writes only the largest value of a month and a date per week', () => {
    show({ current: month(30, '11', (d) => (d === 3 || d === 4 ? null : d * 1e9)), prior: month(31, '10', () => 1e9) });
    expect(heights()).toHaveLength(28);
    expect(screen.getAllByTestId('prior')).toHaveLength(31);
    expect(screen.getByRole('img').textContent).toBe(['30 GB', '11. 1.', '11. 8.', '11. 15.', '11. 22.', '11. 29.'].join(''));
    expect(screen.getByText('데이터 없음: 11. 3., 11. 4.')).toBeTruthy();
  });

  it('shows both values of the day under the pointer', () => {
    show(report().daily!.days);
    fireEvent.pointerEnter(screen.getAllByTestId('day')[1]);
    const tip = screen.getByRole('tooltip').textContent;
    expect(tip).toContain('이번 기간 (12. 22.)2 GB');
    expect(tip).toContain('직전 기간 (12. 15.)3 GB');
    fireEvent.pointerLeave(screen.getAllByTestId('day')[1]);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('has no line for a prior period that is not there', () => {
    show({ ...report().daily!.days, prior: [] });
    expect(screen.queryAllByTestId('prior')).toEqual([]);
    expect(screen.queryByText('직전 기간의 같은 순서 날짜')).toBeNull();
  });

  it('says so when no day has a value', () => {
    show({ current: month(7, '11', () => null), prior: [] });
    expect(screen.getByText('해당하는 항목이 없습니다')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
