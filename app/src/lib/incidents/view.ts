// What the page of the incidents computes (ADR-021). Pure functions, client-safe.
import { rangeToBuckets, TIME_RANGES, type TimeRange } from '../analytics/filters';
import type { PageTopic } from '../chat/page-analysis';
import { koreanMinute } from '../format';
import type { T } from '../i18n/translate';
import { koreanDay } from './delivery';
import { incidentName, kindsText } from './text';
import type { Incident, IncidentEvent, IncidentRow, JudgeStatus } from './types';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The alarm of the judge has the same limit. */
const LATE_AFTER_MIN = 20;

export const PERIOD_DAYS = [1, 7, 30, 90] as const;

/** What goes on comes first, then what happened last. */
export const orderRows = (rows: IncidentRow[]): IncidentRow[] =>
  [...rows].sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active') || b.last.localeCompare(a.last));

/** The incident of a target; of several the one that goes on, then the one that was there last. */
export const incidentByTarget = (rows: IncidentRow[]): Map<string, IncidentRow> =>
  new Map(orderRows(rows).reverse().flatMap((row) => row.targets.map(({ key }) => [key, row])));

/** The page may stay open for days, and the start of its request with it. */
export const inPeriod = (row: IncidentRow, days: number, now: number): boolean =>
  row.endedAt === null || Date.parse(row.endedAt) >= now - days * DAY;

/** As on the operations home: an alarm or the collection itself concerns every cluster. */
export const inCluster = (row: IncidentRow, cluster: string): boolean =>
  cluster === 'all' || row.clusters.includes(cluster) || (row.scope === 'health' && row.clusters.length === 0);

export const judgeIsLate = ({ cycleTs }: JudgeStatus, now: number): boolean =>
  cycleTs === null || now - Date.parse(cycleTs) > LATE_AFTER_MIN * MINUTE;

export type TimelineEntry = { at: string; event: IncidentEvent } | { at: string; stops: number; restarts: number };

/**
 * The events in order. An incident can stop and come back many times a day, so these two are one
 * line for each Korean day, where the last of them was.
 */
export function timeline(events: IncidentEvent[]): TimelineEntry[] {
  const changes = (e: IncidentEvent) => e.kind === 'stop' || e.kind === 'restart';
  const ofDay = new Map<string, IncidentEvent[]>();
  for (const e of events) if (changes(e)) ofDay.set(koreanDay(e.at), [...(ofDay.get(koreanDay(e.at)) ?? []), e]);
  return events.flatMap((event): TimelineEntry[] => {
    const same = changes(event) ? ofDay.get(koreanDay(event.at))! : [event];
    if (same.length === 1) return [{ at: event.at, event }];
    if (same.at(-1) !== event) return [];
    return [{ at: event.at, stops: same.filter((e) => e.kind === 'stop').length, restarts: same.filter((e) => e.kind === 'restart').length }];
  });
}

/** What the "AI analysis" button of one incident asks, or null when the flows of its time are gone. */
export function questionAbout(t: T, incident: Incident, now: number): {
  topic: PageTopic; focus: string[]; params: Record<string, string>; view: { range: TimeRange; namespace: string; category: string };
} | null {
  const { scope, state, start, kinds, targets } = incident;
  const ageMin = (now - Date.parse(start)) / MINUTE;
  const range = state === 'active' ? '1h' : TIME_RANGES.find((r) => rangeToBuckets(r) * 5 >= ageMin);
  if (!range) return null;
  return {
    topic: scope === 'health' ? 'incidentMonitor' : 'incident', focus: targets.map((x) => x.name),
    params: { name: incidentName(incident), start: koreanMinute(start), kinds: kindsText(t, kinds) },
    view: { range, namespace: 'all', category: 'all' },
  };
}
