// The rules of the incidents (ADR-021, section 5 of the spec): what one judgement changes. Pure
// functions, no I/O, no clock: the same input always gives the same incidents with the same ids.
import { HOUR_BUCKETS, type Observation, type Seen } from './observe';
import {
  ALL_CATEGORIES, ENDED_AFTER_MIN, MIN_EVENT_BUCKETS, REPEAT_DAYS, STOPPED_AFTER_MIN, WORSE_AFTER_MIN, WORSE_FACTOR,
  type EventKind, type HeldReason, type Incident, type IncidentEvent, type IncidentKind, type JudgeState, type RateKind,
} from './types';

const MIN = 60_000;
const BUCKET = 5 * MIN;
const DAY_MIN = 24 * 60;
/** One judgement counts at most this much: a gap says nothing about the time in between. */
const STEP_MIN = 5;

export const FIRST_STATE: JudgeState = {
  rev: 0, cycleTs: null, healthAt: null, open: [], targets: {}, sendingSince: null,
  day: { date: '', messages: 0, more: false }, summaryDay: null, outbox: [], lastMessageAt: null,
};

/** `incidents` are only those that changed. An event with `delivery: 'pending'` is one that somebody should hear of. */
export interface Step { state: JudgeState; incidents: Incident[]; events: IncidentEvent[] }

const minutesBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / MIN;
const isRate = (k: IncidentKind): k is RateKind => k === 'retrans' || k === 'timeout';
const union = <T>(a: T[], b: T[]) => [...new Set([...a, ...b])];

const stamp = (iso: string) => iso.replace(/[-:]/g, '').slice(0, 13).replace('T', '-');

/** `20261231-0405-7k2m`: the start in UTC and a hash, so that a run that is repeated writes the same incident. */
export function incidentId(start: string, firstTarget: string): string {
  let hash = 2166136261;
  for (const c of `${start} ${firstTarget}`) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619);
  return `${stamp(start)}-${(hash >>> 0).toString(36).padStart(4, '0').slice(-4)}`;
}

/** The kinds of an observation that are told: never a spike, a rate only with events in enough buckets. */
const tellable = (o: Observation): IncidentKind[] =>
  o.kinds.filter((k) => k !== 'spike' && (!isRate(k) || o.buckets >= MIN_EVENT_BUCKETS));

const whyHeld = (kinds: IncidentKind[]): HeldReason => (kinds.some(isRate) ? 'short' : 'spike');

/** The highest rate of each of these kinds. */
function ratesOf(list: Observation[], kinds: IncidentKind[]): NonNullable<IncidentEvent['rates']> {
  const rates: IncidentEvent['rates'] = {};
  for (const kind of kinds.filter(isRate)) {
    const highest = list.flatMap((o) => o.rates[kind] ?? []).sort((x, y) => y.value - x.value)[0];
    if (highest) rates[kind] = highest;
  }
  return rates;
}

/** Observations that are connected over the end with the most events, in the order of the list. */
function groupsOf(raised: Observation[]): Observation[][] {
  const root = new Map(raised.map((o) => [o.key, o.key]));
  const find = (key: string): string => {
    const up = root.get(key)!;
    return up === key ? key : find(up);
  };
  for (const o of raised) if (o.peer && root.has(o.peer)) root.set(find(o.key), find(o.peer));
  const groups = new Map<string, Observation[]>();
  for (const o of raised) {
    const key = find(o.key);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return [...groups.values()];
}

interface Judgement extends Pick<Seen, 'observations' | 'bytes'> {
  scope: Incident['scope']; at: string;
  /** Minutes since the judgement before this one. */
  passed: number;
  /** How many collections up to this one had no failed query, without a break. */
  whole: number;
  /** False for a target of which nothing was read: its incident stays as it is, for a day. */
  read: (key: string) => boolean;
  figures: Seen['figures'] | null;
}

type Live = { incident: Incident; absent: number; gone: Record<string, string>; read?: string };

function judge(state: JudgeState, open: Incident[], input: Judgement): Step {
  const { at, scope, whole, bytes } = input;
  const events: IncidentEvent[] = [];
  const before = new Map(open.map((i) => [i.id, JSON.stringify(i)]));
  const byId = new Map(open.map((i) => [i.id, structuredClone(i)]));
  const live: Live[] = state.open.flatMap(({ id, absent, gone, read }) => {
    const incident = byId.get(id);
    return incident ? [{ incident, absent, gone: { ...gone }, read }] : [];
  });
  const targets = structuredClone(state.targets);
  const say = (incident: Incident, kind: EventKind, more: Partial<IncidentEvent> = {}, time = at) => {
    const same = events.filter((e) => e.incident === incident.id && e.at === time && e.kind === kind).length;
    events.push({ incident: incident.id, at: time, kind, ...(same ? { seq: same + 1 } : {}), ...more });
  };

  // A failed query can look like a change, but not like a retransmission: nothing is gone unless the
  // whole hour was read, and nothing has grown unless the hour before was read as well.
  const untrue: IncidentKind[] = [...(whole < HOUR_BUCKETS ? ['missing' as const] : []), ...(whole < 2 * HOUR_BUCKETS ? ['spike' as const] : [])];
  const listed = !untrue.length ? input.observations
    : input.observations.map((o) => ({ ...o, kinds: o.kinds.filter((k) => !untrue.includes(k)) }))
      .filter((o) => o.kinds.length || Object.keys(o.rates).length);
  const unsure = new Set(input.observations.filter((o) => o.kinds.some((k) => untrue.includes(k))).map((o) => o.key));
  const raised = listed.filter((o) => o.kinds.length);

  const holding = (key: string | null) =>
    live.find((l) => l.incident.targets.some((t) => t.key === key));
  const members = new Map<Live, Observation[]>();
  const started = new Set<Live>();
  for (const group of groupsOf(raised)) {
    const own = group.map((o) => holding(o.key) ?? holding(o.peer));
    let shared = own.filter((l) => l !== undefined)
      .sort((x, y) => x.incident.start.localeCompare(y.incident.start) || x.incident.id.localeCompare(y.incident.id))[0];
    if (!shared) {
      shared = { incident: begin(group, scope), absent: 0, gone: {} };
      live.push(shared);
      started.add(shared);
    }
    group.forEach((o, i) => {
      const l = own[i] ?? shared;
      members.set(l, [...(members.get(l) ?? []), o]);
    });
  }

  const seenLately = (key: string) => Object.values(targets[key] ?? {}).some((seen) => minutesBetween(seen, at) <= DAY_MIN);
  for (const [l, observed] of members) {
    const { incident } = l;
    const joined = observed.filter((o) => !incident.targets.some((t) => t.key === o.key));
    for (const { key, name, kind, namespace, first } of joined) {
      incident.targets.push({ key, name, kind, namespace, since: first, fresh: !seenLately(key), told: false });
    }
    for (const o of observed) if (o.kinds.includes('missing')) l.gone[o.key] ??= o.last;
    describeChange(incident, observed, joined, started.has(l));
  }
  // Only now: the targets of one step must not make each other known.
  for (const [{ incident }, observed] of members) {
    for (const { key } of observed) targets[key] = { ...targets[key], [incident.id]: at };
  }

  /** What is new in an incident, in events; the first message covers everything that is known then. */
  function describeChange(incident: Incident, observed: Observation[], joined: Observation[], isNew: boolean) {
    const kinds = union([], observed.flatMap((o) => o.kinds));
    const newKinds = kinds.filter((k) => !incident.kinds.includes(k));
    const loud = observed.filter((o) => tellable(o).length);
    const loudKinds = union([], loud.flatMap(tellable));
    const keys = (list: Observation[]) => list.map((o) => o.key);
    const withKind = (list: Observation[], wanted: IncidentKind[]) => keys(list.filter((o) => o.kinds.some((k) => wanted.includes(k))));
    incident.kinds = union(incident.kinds, kinds);
    incident.clusters = union(incident.clusters, observed.flatMap((o) => o.clusters));
    incident.vpcs = union(incident.vpcs, observed.flatMap((o) => o.vpcs));
    if (isNew) incident.nth = 1 + earlier(observed, incident.start).length;
    const tellAll = () => {
      for (const t of incident.targets) if (loud.some((o) => o.key === t.key)) t.told = true;
      incident.toldKinds = union(incident.toldKinds, loudKinds);
      incident.messageAt = at;
    };
    const highest = (kind: RateKind) => ratesOf(loud.filter((o) => tellable(o).includes(kind)), [kind])[kind]?.value ?? 0;

    if (!incident.told && loud.length) {
      incident.told = true;
      incident.held = null;
      incident.figures = input.figures?.(incident.targets.map((t) => t.key)) ?? null;
      for (const kind of loudKinds.filter(isRate)) incident.peaks[kind] = highest(kind);
      tellAll();
      say(incident, isNew ? 'start' : 'raised',
        { targets: keys(loud), kinds: loudKinds, rates: ratesOf(loud, loudKinds), delivery: 'pending' }, isNew ? incident.start : at);
      return;
    }
    const held = whyHeld(incident.kinds);
    if (!incident.told) incident.held = held;
    if (isNew) {
      incident.figures = input.figures?.(incident.targets.map((t) => t.key)) ?? null;
      say(incident, 'start', { targets: keys(observed), kinds, rates: ratesOf(observed, kinds), delivery: 'held', held }, incident.start);
      return;
    }

    const toTell = incident.told ? loud : [];
    const arrived = toTell.filter((o) => incident.targets.some((t) => t.key === o.key && !t.told));
    const fresh = arrived.filter((o) => incident.targets.some((t) => t.key === o.key && t.fresh));
    const untoldKinds = incident.told ? loudKinds.filter((k) => !incident.toldKinds.includes(k)) : [];
    const quietKinds = newKinds.filter((k) => !untoldKinds.includes(k));
    const quietly = joined.filter((o) => !fresh.includes(o));
    if (quietly.length) {
      const loudToo = quietly.every((o) => tellable(o).length);
      const theirs = union([], quietly.flatMap((o) => o.kinds));
      say(incident, 'target', { targets: keys(quietly), kinds: theirs, rates: ratesOf(quietly, theirs),
        // A target that somebody was told of within a day is not worth another message.
        ...(loudToo ? {} : { delivery: 'held', held: whyHeld(theirs) }) });
    }
    if (quietKinds.length) {
      say(incident, 'kind', { targets: withKind(observed, quietKinds), kinds: quietKinds, rates: ratesOf(observed, quietKinds),
        delivery: 'held', held: whyHeld(quietKinds) });
    }

    const messages = events.length;
    if (fresh.length) {
      const theirs = union([], fresh.flatMap(tellable));
      say(incident, 'target', { targets: keys(fresh), kinds: theirs, rates: ratesOf(fresh, theirs), delivery: 'pending' });
    }
    if (untoldKinds.length) {
      say(incident, 'kind', { targets: withKind(loud, untoldKinds), kinds: untoldKinds, rates: ratesOf(loud, untoldKinds), delivery: 'pending' });
    }
    const waited = incident.messageAt === null || minutesBetween(incident.messageAt, at) >= WORSE_AFTER_MIN;
    for (const kind of incident.told ? loudKinds.filter(isRate) : []) {
      const value = highest(kind);
      const peak = incident.peaks[kind];
      if (peak === undefined || value < WORSE_FACTOR * peak) {
        incident.peaks[kind] = Math.max(peak ?? 0, value);
      } else if (waited) {
        incident.peaks[kind] = value;
        const worst = loud.filter((o) => o.rates[kind]?.value === value);
        say(incident, 'worse', { targets: keys(worst), kinds: [kind], rates: ratesOf(worst, [kind]), worse: { kind, value, before: peak }, delivery: 'pending' });
      }
    }
    if (events.length > messages) tellAll();
    else for (const t of incident.targets) if (arrived.some((o) => o.key === t.key)) t.told = true;
  }

  /** The incidents that these targets were in within 7 days before `start`, however long ago those began. */
  function earlier(observed: Observation[], start: string): string[] {
    return union([], observed.flatMap((o) => Object.entries(targets[o.key] ?? {})
      .filter(([, seen]) => minutesBetween(seen, start) <= REPEAT_DAYS * DAY_MIN).map(([id]) => id)));
  }

  const end = (incident: Incident, outcome: Incident['outcome']) => {
    Object.assign(incident, { state: 'ended', outcome, endedAt: at });
    say(incident, 'end');
  };
  for (const l of live) {
    const { incident } = l;
    if (incident.scope !== scope) continue;
    if (!incident.targets.some((t) => input.read(t.key))) {
      // A monitor that was deleted has no value ever again.
      if (minutesBetween(l.read ?? incident.last, at) >= ENDED_AFTER_MIN) end(incident, 'unread');
      continue;
    }
    if (scope === 'health') l.read = at;
    const own = listed.filter((o) => incident.targets.some((t) => t.key === o.key));
    // The list may hold a target for its traffic alone; the times are those of the problem.
    for (const o of own) if ((o.buckets > 0 || o.kinds.length) && o.last > incident.last) incident.last = o.last;
    let overdue = false;
    for (const [key, since] of Object.entries(l.gone)) {
      if (bytes(key) > 0) delete l.gone[key];
      else if (minutesBetween(since, at) >= ENDED_AFTER_MIN) overdue = true;
    }
    const waiting = Object.values(l.gone).some((since) => minutesBetween(since, at) < ENDED_AFTER_MIN);
    if (scope === 'flows') incident.noTraffic = incident.targets.every((t) => bytes(t.key) === 0);

    if (own.length || waiting) {
      l.absent = 0;
      // Another problem goes on: from now on the incident ends like any other.
      for (const [key, since] of Object.entries(l.gone)) if (minutesBetween(since, at) >= ENDED_AFTER_MIN) delete l.gone[key];
      if (incident.state === 'stopped') {
        incident.state = 'active';
        incident.restarts += 1;
        say(incident, 'restart');
      }
      continue;
    }
    if (whole < ALL_CATEGORIES || incident.targets.some((t) => unsure.has(t.key))) continue;
    l.absent += input.passed;
    if (overdue || l.absent >= ENDED_AFTER_MIN) {
      end(incident, overdue ? 'notReturned' : 'quiet');
    } else if (incident.state === 'active' && l.absent >= STOPPED_AFTER_MIN) {
      incident.state = 'stopped';
      say(incident, 'stop');
    }
  }

  return {
    state: {
      ...state,
      open: live.filter((l) => l.incident.state !== 'ended')
        .map(({ incident, absent, gone, read }) => ({ id: incident.id, absent, gone, ...(read ? { read } : {}) })),
      targets: recent(targets, at),
    },
    incidents: live.map((l) => l.incident).filter((i) => JSON.stringify(i) !== before.get(i.id)),
    events,
  };
}

function begin(group: Observation[], scope: Incident['scope']): Incident {
  const start = group.map((o) => o.first).sort()[0];
  return {
    id: incidentId(start, group[0].key), scope, state: 'active', outcome: null, start, last: group.map((o) => o.last).sort().at(-1)!,
    endedAt: null, targets: [], kinds: [], toldKinds: [], peaks: {}, restarts: 0, nth: 1, noTraffic: false, clusters: [], vpcs: [],
    told: false, messageAt: null, sentAt: null, held: null, figures: null, analysis: null,
  };
}

/** What is needed to count the incidents of 7 days. */
function recent(targets: JudgeState['targets'], at: string): JudgeState['targets'] {
  return Object.fromEntries(Object.entries(targets)
    .map(([key, seen]) => [key, Object.fromEntries(Object.entries(seen).filter(([, last]) => minutesBetween(last, at) <= REPEAT_DAYS * DAY_MIN))] as const)
    .filter(([, seen]) => Object.keys(seen).length));
}

const passedSince = (last: string | null, at: string) =>
  (last === null ? 0 : Math.min(STEP_MIN, Math.max(0, minutesBetween(last, at))));
const bucketOf = (iso: string) => new Date(Math.floor(Date.parse(iso) / BUCKET) * BUCKET).toISOString();

/** `at` is the newest bucket of the collection `cycleTs`. Nothing changes when the two hours cannot be compared. */
export function judgeFlows(
  state: JudgeState, open: Incident[], input: { at: string; cycleTs: string; whole: number } & Seen,
): Step {
  const { cycleTs, observed, compared, ...rest } = input;
  if (!observed || !compared) return { state: { ...state, cycleTs }, incidents: [], events: [] };
  const step = judge(state, open, {
    ...rest, scope: 'flows', read: () => true, passed: passedSince(state.cycleTs && bucketOf(state.cycleTs), input.at),
  });
  return { ...step, state: { ...step.state, cycleTs } };
}

/** The health that AWS measures per monitor. It does not depend on the collection. */
export function judgeHealth(
  state: JudgeState, open: Incident[],
  { at, monitors }: { at: string; monitors: { name: string; degraded: boolean; cluster: string | null }[] },
): Step {
  const keyOf = (name: string) => `monitor:${name}`;
  const read = new Set(monitors.map((m) => keyOf(m.name)));
  const step = judge(state, open, {
    scope: 'health', at, whole: Infinity, passed: passedSince(state.healthAt, at), read: (key) => read.has(key), bytes: () => 0, figures: null,
    observations: monitors.filter((m) => m.degraded).map((m) => ({
      key: keyOf(m.name), name: m.name, kind: 'monitor', namespace: null, severity: 'critical', kinds: ['nhi'], rates: {}, buckets: 0,
      first: at, last: at, peer: null, clusters: m.cluster ? [m.cluster] : [], vpcs: [],
    })),
  });
  return { ...step, state: { ...step.state, healthAt: at } };
}
