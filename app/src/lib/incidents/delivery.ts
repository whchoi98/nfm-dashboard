// Which events of a judgement become a message, and when the daily summary is due (ADR-021,
// "messages" in section 5 of the spec). Pure functions; the clock comes from the caller.
import { koreanMinute } from '../format';
import type { Step } from './rules';
import { MESSAGES_A_DAY, type HeldReason, type IncidentEvent, type IncidentKind, type JudgeState, type Known } from './types';

export interface Policy { sending: boolean; now: string; known: Known[] }

/** The hour of the daily summary, in Korean time. */
const SUMMARY_HOUR = '09';

export const koreanDay = (at: string) => koreanMinute(at).slice(0, 10);

/** Whether somebody marked each of these kinds for each of these targets. */
export function isKnown(known: Known[], targets: string[], kinds: IncidentKind[], now: string): boolean {
  const marked = new Set(known.filter((k) => Date.parse(k.until) > Date.parse(now)).map((k) => `${k.target} ${k.kind}`));
  return targets.length > 0 && kinds.length > 0 && targets.every((t) => kinds.every((k) => marked.has(`${t} ${k}`)));
}

/** Events that wait become one message, or keep the reason why there is none. */
export function deliver(step: Step, { sending, now, known }: Policy): Step {
  const sendingSince = sending ? step.state.sendingSince ?? now : null;
  const date = koreanDay(now);
  const day = step.state.day.date === date ? { ...step.state.day } : { date, messages: 0, more: false };
  const outbox = [...step.state.outbox];
  const startOf = new Map(step.incidents.map((i) => [i.id, i.start]));

  const reasonOf = (e: IncidentEvent): HeldReason | null => {
    if (sendingSince === null) return 'off';
    const older = Date.parse(startOf.get(e.incident) ?? e.at) < Date.parse(sendingSince);
    if (older && (e.kind === 'start' || e.kind === 'raised')) return 'before';
    return isKnown(known, e.targets ?? [], e.kinds ?? [], now) ? 'known' : null;
  };
  const judged = step.events.map((event) => ({ event, waits: event.delivery === 'pending', reason: event.delivery === 'pending' ? reasonOf(event) : null }));
  const toSend = judged.filter((j) => j.waits && !j.reason);
  if (toSend.length && day.messages < MESSAGES_A_DAY) {
    day.messages += 1;
    outbox.push({ kind: 'events', at: now, refs: toSend.map(({ event: { incident, at, kind, seq } }) => ({ id: incident, at, event: kind, ...(seq ? { seq } : {}) })) });
  } else if (toSend.length) {
    for (const j of toSend) j.reason = 'limit';
    if (!day.more) outbox.push({ kind: 'more', at: now });
    day.more = true;
  }

  return {
    state: { ...step.state, sendingSince, day, outbox },
    events: judged.map(({ event, reason }) => (reason ? { ...event, delivery: 'held', held: reason } : event)),
    incidents: step.incidents.map((incident) => {
      const own = judged.filter((j) => j.waits && j.event.incident === incident.id);
      return own.length ? { ...incident, held: own.every((j) => j.reason) ? own[0].reason : null } : incident;
    }),
  };
}

/** The Korean day whose summary has to be sent now, or null. */
export function summaryDue(state: JudgeState, now: string): string | null {
  const [day, time] = koreanMinute(now).split(' ');
  return state.sendingSince !== null && time.startsWith(SUMMARY_HOUR) && state.summaryDay !== day ? day : null;
}
