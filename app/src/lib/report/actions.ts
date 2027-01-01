// The action items of the report: four rules over the pairs of the period, one item per pair.
// The thresholds are the defaults of the product and not the settings of the reader, so that
// everybody who opens the link reads the same document.
import { MIN_JUDGED_BYTES, ratePerGb } from '../analytics/aggregate';
import { breachSeverity, DEFAULT_TIMEOUT_RATE } from '../analytics/reliability';
import type { PairDay, PairRecord } from './build';
import { startMs, type Period } from './period';
import type { Action, ActionKind, Actions, Severity } from './types';

/** 5-minute buckets with timeouts in one day: an hour, and six hours. */
export const FAILURE_BUCKETS = 12;
export const FAILURE_BUCKETS_CRITICAL = 72;
export const SURGE = 3;
export const DROP = 0.5;
export const MIN_CHANGED_BYTES = 1e9;
const COST_ITEMS = 3;
const MIN_COST_INCREASE = 0.01;
const MAX_ITEMS = 15;
/** Of these, places for changes: most problems are there every week and would leave no room. */
const CHANGE_ITEMS = 5;
const BUCKET_MS = 300_000;

const RANK: Record<Severity, number> = { critical: 0, warn: 1, info: 2 };
const worse = (a: Severity, b: Severity) => (RANK[a] <= RANK[b] ? a : b);

/** In the order in which an item names them: a failure first, whichever day it was. */
const PROBLEMS = ['failure', 'retransmissions', 'timeouts'] as const;

interface BadDay extends PairDay { kinds: ActionKind[]; severity: Severity }

/** What is wrong with a day, null when nothing is. */
function judge(day: PairDay): BadDay | null {
  const found: [ActionKind, Severity][] = [];
  // Without traffic every timeout is one too many; with traffic the usual threshold decides.
  const failing = day.timeoutBuckets >= FAILURE_BUCKETS
    && (day.bytes === 0 || ratePerGb(day.timeouts, day.bytes) > DEFAULT_TIMEOUT_RATE);
  if (failing) found.push(['failure', day.timeoutBuckets >= FAILURE_BUCKETS_CRITICAL ? 'critical' : 'warn']);
  if (day.bytes >= MIN_JUDGED_BYTES) {
    const retransmissions = breachSeverity({ ...day, timeouts: 0 });
    const timeouts = breachSeverity({ ...day, retransmissions: 0 });
    if (retransmissions) found.push(['retransmissions', retransmissions]);
    if (timeouts) found.push(['timeouts', timeouts]);
  }
  if (found.length === 0) return null;
  return { ...day, kinds: found.map(([kind]) => kind), severity: found.map(([, s]) => s).reduce(worse) };
}

/** The buckets of a bad day with the events that made it bad. */
const spans = (day: BadDay) => [
  day.kinds.includes('retransmissions') ? day.retransSpan : null,
  day.kinds.some((k) => k !== 'retransmissions') ? day.timeoutSpan : null,
].filter((s) => s !== null);

function problemOf(pair: PairRecord, period: Period) {
  const bad = pair.days.map(judge).filter((d) => d !== null);
  const days = bad.filter((d) => d.day >= period.from);
  if (days.length === 0) return null;
  const [first, last] = [days[0], days[days.length - 1]];
  const has = (kind: ActionKind) => days.some((d) => d.kinds.includes(kind));
  const sum = (of: BadDay[], field: 'bytes' | 'retransmissions' | 'timeouts') => of.reduce((n, d) => n + d[field], 0);
  // Only of the days over that threshold: with the others the rate could be below it.
  const rate = (event: 'retransmissions' | 'timeouts', ...kinds: ActionKind[]) => {
    const own = days.filter((d) => d.kinds.some((k) => kinds.includes(k)));
    const bytes = sum(own, 'bytes');
    return bytes > 0 && bytes >= own.length * MIN_JUDGED_BYTES ? ratePerGb(sum(own, event), bytes) : null;
  };
  const at = (day: string, bucket: number) => startMs(day) + bucket * BUCKET_MS;
  return {
    // A lasting failure says more than the rate of the same timeouts.
    kinds: PROBLEMS.filter((kind) => has(kind) && !(kind === 'timeouts' && has('failure'))),
    severity: days.map((d) => d.severity).reduce(worse),
    ended: last.day < period.to,
    badDays: days.length,
    first: at(first.day, Math.min(...spans(first).map(([from]) => from))),
    last: at(last.day, Math.max(...spans(last).map(([, to]) => to))),
    sinceBefore: period.prior && pair.prior && bad.some((d) => d.day < period.from),
    retransRate: rate('retransmissions', 'retransmissions'),
    timeoutRate: rate('timeouts', 'timeouts', 'failure'),
    events: sum(days, 'retransmissions') + sum(days, 'timeouts'),
  };
}

/** Nodes and addresses come and go. A workload or an outside service that is new or gone is news. */
const lasting = (end: string) => /^[wx]:/.test(end);

/** The first n of a list. The largest increases of cost are always among them: dollars do not compare with events or bytes. */
function pick(list: Action[], n: number): Action[] {
  const cost = (i: Action) => i.kinds.includes('cost');
  const others = new Set(list.filter((i) => !cost(i)).slice(0, n - list.filter(cost).length));
  return list.filter((i) => cost(i) || others.has(i));
}

export function findActions(pairs: PairRecord[], period: Period): Actions {
  // The prior period scaled to the length of this one: months differ in days.
  const scale = period.prior ? period.days / period.prior.days : 0;
  const increase = (p: PairRecord) => (p.usd.prior === null ? 0 : p.usd.current - p.usd.prior * scale);
  const costliest = new Set([...pairs].filter((p) => increase(p) >= MIN_COST_INCREASE)
    .sort((a, b) => increase(b) - increase(a)).slice(0, COST_ITEMS));

  const change = (p: PairRecord): ActionKind | null => {
    if (p.prior === null) return null;
    const [now, before] = [p.current.bytes, p.prior.bytes * scale];
    if (Math.max(now, before) < MIN_CHANGED_BYTES) return null;
    if ((now === 0 || before === 0) && !(lasting(p.a) && lasting(p.b))) return null;
    if (now >= SURGE * before) return 'surge';
    return now <= DROP * before ? 'drop' : null;
  };

  const found: (Action & { weight: number })[] = [];
  for (const p of pairs) {
    const problem = problemOf(p, period);
    const changed = change(p);
    const kinds = [...(problem?.kinds ?? []), ...(changed ? [changed] : []), ...(costliest.has(p) ? ['cost' as const] : [])];
    if (kinds.length === 0) continue;
    const { events = 0, ...state } = problem ?? {
      severity: 'info' as const, ended: false, badDays: 0, first: null, last: null, sinceBefore: false,
      retransRate: null, timeoutRate: null,
    };
    found.push({
      a: p.a, b: p.b, addresses: p.addresses, pods: p.pods, current: p.current, prior: p.prior, usd: p.usd,
      ...state, kinds,
      // Events, else bytes, else dollars, which are always fewer than the bytes of a change.
      weight: problem ? events : changed ? Math.abs(p.current.bytes - (p.prior?.bytes ?? 0) * scale) : increase(p),
    });
  }
  const fails = (i: Action) => i.kinds[0] === 'failure';
  const first = (yes: boolean) => (yes ? 0 : 1);
  // What the report has room for: failures, then what happened most often. Whether it is over or was
  // always there does not matter for a place, or a few events of every day would hide an incident.
  found.sort((x, y) => RANK[x.severity] - RANK[y.severity] || first(fails(x)) - first(fails(y))
    || y.weight - x.weight || (x.a + x.b < y.a + y.b ? -1 : 1));
  const all = found.map(({ weight: _weight, ...item }): Action => item);
  const problems = all.filter((i) => i.badDays > 0);
  const changes = all.filter((i) => i.badDays === 0);
  const room = MAX_ITEMS - Math.min(CHANGE_ITEMS, changes.length);
  const shown = pick(problems, room);
  return {
    problems: [...shown.filter((i) => !i.ended), ...shown.filter((i) => i.ended)],
    problemCount: problems.length,
    changes: pick(changes, MAX_ITEMS - shown.length),
    changeCount: changes.length,
  };
}
