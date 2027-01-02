// The bars of the incidents over the time of the period (/incidents). Pure, client-safe.
import { koreanMinute } from '../format';
import type { IncidentRow } from './types';

const HOUR = 3_600_000;
const KOREA = 9 * HOUR;
/** In percent of the period: what is shorter could not be seen or selected. */
const MIN_WIDTH = 1;
/** Hours between the marks of the time axis, per period in days. */
const TICK_HOURS: Record<number, number> = { 1: 4, 7: 24, 30: 5 * 24, 90: 15 * 24 };

/** `left` and `width` in percent of the period. */
export interface IncidentBar { id: string; lane: number; left: number; width: number }

/**
 * A bar from the first to the last time with the problem. Two that overlap are in different lanes, and
 * those that go on are at the top. `before`: over when the period began, so without a bar.
 */
export function incidentBars(
  rows: Pick<IncidentRow, 'id' | 'state' | 'start' | 'last'>[], days: number, now: number,
): { bars: IncidentBar[]; lanes: number; before: number } {
  const span = days * 24 * HOUR;
  const at = (time: string) => ((Date.parse(time) - (now - span)) / span) * 100;
  const within = rows.filter((row) => at(row.last) >= 0);
  const lanes: IncidentBar[][] = [];
  const bars = [...within]
    .sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active') || a.start.localeCompare(b.start))
    .map((row) => {
      const start = Math.max(0, at(row.start));
      const width = Math.max(MIN_WIDTH, Math.min(100, at(row.last)) - start);
      const left = Math.min(start, 100 - width);
      const free = (lane: IncidentBar[]) => lane.every((b) => b.left + b.width < left || left + width < b.left);
      const found = lanes.findIndex(free);
      const bar = { id: row.id, lane: found < 0 ? lanes.length : found, left, width };
      (lanes[bar.lane] ??= []).push(bar);
      return bar;
    });
  return { bars, lanes: lanes.length, before: rows.length - within.length };
}

/** Marks at Korean midnights, or at clock times of a single day, as the times of the list. */
export function periodTicks(days: number, now: number): { left: number; label: string }[] {
  const span = days * 24 * HOUR;
  const step = (TICK_HOURS[days] ?? 24) * HOUR;
  const first = Math.ceil((now - span + KOREA) / step) * step - KOREA;
  const ticks = [];
  for (let at = first; at <= now; at += step) {
    const text = koreanMinute(at);
    ticks.push({ left: ((at - (now - span)) / span) * 100, label: days === 1 ? text.slice(11) : text.slice(5, 10) });
  }
  return ticks;
}
