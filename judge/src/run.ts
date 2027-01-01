// One run of the judge (ADR-021), once a minute: judges a collection that nobody has judged yet and
// the health of the monitors, stores what changed, and only then sends it. A run that is cut off is
// made up for by the next one, since every step starts from what is stored.
import { countOnce, knownClusters } from '../../app/src/lib/count-once';
import { mapPool, recentBuckets } from '../../app/src/lib/ddb';
import { translator } from '../../app/src/lib/i18n/translate';
import { deliver, summaryDue } from '../../app/src/lib/incidents/delivery';
import { HOUR_BUCKETS, observe, type Seen } from '../../app/src/lib/incidents/observe';
import { judgeFlows, judgeHealth, type Step } from '../../app/src/lib/incidents/rules';
import * as table from '../../app/src/lib/incidents/store';
import { eventsMessage, moreMessage, summaryMessage, type Message } from '../../app/src/lib/incidents/text';
import { ALL_CATEGORIES, type Incident, type IncidentEvent, type JudgeState, type Outbox } from '../../app/src/lib/incidents/types';
import { clusterNamer } from '../../app/src/lib/monitors';
import type { CollectionStatus, FlowEdge } from '../../app/src/lib/types';

const MIN = 60_000;
/** Two hours of collections, for the age of the last complete one. */
const HISTORY = 24;
const HISTORY_MIN = HISTORY * 5;
/** Five minutes less what the schedule may be early. */
const HEALTH_EVERY = 4.5 * MIN;
/** Buckets that are read at the same time, each with one query per monitor. */
const READ_AT_ONCE = 6;
const ANALYSES = 5;
const ANALYSIS_TIME = 25_000;
/** A message that is not accepted by then waits for the next minute, so it may arrive twice but holds nothing up. */
const PUBLISH_TIME = 15_000;
/** A message that waited longer goes out as it is. */
const ANALYSIS_UNTIL = 2 * MIN;
/** A message that SNS refuses is tried for a day, so that the alarm on waiting messages goes off. */
const REFUSED_UNTIL = 24 * 60 * MIN;
/** Messages are Korean (section 5 of the spec). */
const t = translator('ko');

export type Store = Pick<typeof table,
  'readJudge' | 'readIncidents' | 'readEvents' | 'listIncidents' | 'commit' | 'delivered' | 'withheld' | 'setAnalysis'>;

/** What a run needs of the world outside; `handler.ts` has the real one. */
export interface Deps {
  now: () => number;
  sending: boolean;
  appUrl: string;
  clusterOf: (monitor: string) => string | null;
  store: Store;
  /** The last collections, the newest last. */
  history: (n: number) => Promise<CollectionStatus[]>;
  /** What a collection shows: `look` over the table of the flows. */
  look: (cycleTs: string) => Promise<Look>;
  /** The health indicator per monitor, 0 is healthy. */
  health: () => Promise<Record<string, number>>;
  analyze: (incident: Incident, signal: AbortSignal) => Promise<{ ko: string; en: string } | null>;
  publish: (message: Message, signal: AbortSignal) => Promise<void>;
  /** Writes a line to the log as it is, without the prefix of `console.log`. */
  write: (line: string) => void;
}

export type Look = Seen & { at: string };

/** Each flow once and under the names of the pages, with the cluster where several are collected. */
export const named = (flows: FlowEdge[]) => countOnce(flows, clusterNamer(process.env.MONITORS));

/** The two hours out of their buckets, the newest first, as `getFlowsWindowPair` has them for the pages. */
function hoursOf(buckets: FlowEdge[][]): { current: FlowEdge[]; prior: FlowEdge[] } {
  const hours = [buckets.slice(0, HOUR_BUCKETS).flat(), buckets.slice(HOUR_BUCKETS).flat()];
  const [current, prior] = clusterNamer(process.env.MONITORS) ? knownClusters(hours) : hours;
  return { current, prior };
}

/** Reads the two hours that end with a collection, by its own buckets and not by those of the clock. */
export async function look(cycleTs: string, read: (bucket: string) => Promise<FlowEdge[]>, clusterOf: Deps['clusterOf']): Promise<Look> {
  const buckets = recentBuckets(2 * HOUR_BUCKETS, Date.parse(cycleTs));
  const flows = await mapPool(buckets, READ_AT_ONCE, async (bucket) => named(await read(bucket)));
  return { at: buckets[0], ...observe(hoursOf(flows), buckets[0], clusterOf) };
}

const isComplete = ({ stats }: CollectionStatus) => stats.failed === 0 && stats.succeeded > 0;
/** How many of these collections were complete, from the newest back to the first that was not. */
const wholeOf = (history: CollectionStatus[]) => history.length - 1 - history.findLastIndex((c) => !isComplete(c));
/** The newest collection up to which every category was read. */
const lastWhole = (history: CollectionStatus[]) =>
  history.findLast((_, i) => history.slice(Math.max(0, i + 1 - ALL_CATEGORIES), i + 1).every(isComplete));

/** The answer of `work`, or an error when there is none in time; the signal then ends the work. */
async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => { fail(new Error(`no answer within ${ms / 1000} s`)); stop.abort(); }, ms);
  });
  try {
    return await Promise.race([work(stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}
/** SNS does not take this message for what is in it; any other failure would meet the next one as well. */
const isRefused = (error: unknown) => (error as Error).name.startsWith('InvalidParameter');
const isStart = (e: { event: IncidentEvent['kind'] }) => e.event === 'start' || e.event === 'raised';

function warn(event: string, error: unknown): void {
  console.warn(JSON.stringify({ event, error: (error as Error).name, message: (error as Error).message }));
}

/** 'conflict': somebody else wrote in between, so this run changed nothing more and says nothing. */
export async function run(deps: Deps): Promise<'done' | 'conflict'> {
  try {
    await judgeAndSend(deps);
    return 'done';
  } catch (error) {
    if (!(error instanceof table.ConflictError)) throw error;
    warn('judged_by_somebody_else', error);
    return 'conflict';
  }
}

async function judgeAndSend(deps: Deps): Promise<void> {
  const { store, sending } = deps;
  const now = () => new Date(deps.now()).toISOString();
  const read = await store.readJudge();
  let state: JudgeState = read.state;
  const incidents = new Map(read.open.map((i) => [i.id, i]));

  async function keep(step: Step): Promise<void> {
    const decided = deliver(step, { sending, now: now(), known: read.known });
    state = await store.commit(state, decided);
    for (const i of decided.incidents) incidents.set(i.id, i);
    if (decided.events.length) {
      console.log(JSON.stringify({ event: 'judged', cycleTs: state.cycleTs, open: state.open.length, events: decided.events.map((e) => e.kind), waiting: state.outbox.length }));
    }
  }
  const open = () => state.open.flatMap(({ id }) => incidents.get(id) ?? []);

  /** How many messages at the front of the outbox were refused in this run; new ones come after them. */
  let refused = 0;
  // What waits goes out first: a failure further down must not hold it back.
  let sendable = await empty();

  const history = await deps.history(HISTORY);
  const newest = history.at(-1);
  if (newest && newest.cycleTs > (state.cycleTs ?? '')) {
    const seen = await deps.look(newest.cycleTs);
    await keep(judgeFlows(state, open(), { ...seen, cycleTs: newest.cycleTs, whole: wholeOf(history) }));
  }

  if (deps.now() - Date.parse(state.healthAt ?? '1970-01-01') >= HEALTH_EVERY) {
    const health = await deps.health().catch((error: unknown) => warn('health_not_read', error));
    if (health) {
      const monitors = Object.entries(health).map(([name, value]) => ({ name, degraded: value > 0, cluster: deps.clusterOf(name) }));
      await keep(judgeHealth(state, open(), { at: now(), monitors }));
    }
  }

  const day = summaryDue(state, now());
  if (day) {
    const next: JudgeState = { ...state, summaryDay: day, outbox: [...state.outbox, { kind: 'summary', at: now() }] };
    state = await store.commit(state, { state: next, incidents: [], events: [] });
  }

  if (sendable) sendable = await empty();

  const age = (at: string | undefined) => (at ? Math.round((deps.now() - Date.parse(at)) / MIN * 10) / 10 : undefined);
  // The last line of a run that worked: when it is missing, the alarm goes off.
  deps.write(metricsLine(deps.now(), {
    MinutesSinceCompleteCollection: age(lastWhole(history)?.cycleTs) ?? HISTORY_MIN,
    MinutesOldestWaitingMessage: age(state.outbox[0]?.at) ?? 0,
  }));

  /** Sends what is in the outbox, or closes it when sending is off. False when nothing can be sent now. */
  async function empty(): Promise<boolean> {
    while (state.outbox.length > refused) {
      const entry = state.outbox[refused];
      const message = sending ? await compose(entry) : null;
      if (!message) {
        // Switched off, or a summary without anything to list, which has no events to keep a reason.
        state = await store.withheld(state, refused, 'off');
        continue;
      }
      try {
        await within(PUBLISH_TIME, (signal) => deps.publish(message, signal));
      } catch (error) {
        warn('message_not_sent', error);
        if (!isRefused(error)) return false;
        if (deps.now() - Date.parse(entry.at) >= REFUSED_UNTIL) state = await store.withheld(state, refused, 'refused');
        else refused += 1;
        continue;
      }
      state = await store.delivered(state, refused, now());
    }
    return true;
  }

  async function compose(entry: Outbox): Promise<Message | null> {
    if (entry.kind !== 'events') {
      if (entry.kind === 'more') return moreMessage(t, deps.appUrl);
      const since = new Date(deps.now() - 24 * 60 * MIN).toISOString();
      return summaryMessage(t, {
        basis: state.cycleTs ?? now(), incidents: await store.listIncidents({ from: since, to: now() }), known: read.known, now: now(), appUrl: deps.appUrl,
      });
    }
    const ids = [...new Set(entry.refs.map((r) => r.id))];
    const [events, stored] = await Promise.all([store.readEvents(entry.refs), store.readIncidents(ids)]);
    const isNew = new Set(entry.refs.filter(isStart).map((r) => r.id));
    const analysed = deps.now() - Date.parse(entry.at) > ANALYSIS_UNTIL ? stored : await withAnalyses(stored, isNew);
    return eventsMessage(t, analysed.map((incident) => ({ incident, events: events.filter((e) => e.incident === incident.id) })), deps.appUrl);
  }

  /** The new incidents with their first analysis, as far as it is there in time. */
  async function withAnalyses(stored: Incident[], isNew: Set<string>): Promise<Incident[]> {
    const wanted = stored.filter((i) => isNew.has(i.id) && i.figures && !i.analysis).slice(0, ANALYSES);
    if (!wanted.length) return stored;
    const found = new Map<string, Incident['analysis']>();
    await within(ANALYSIS_TIME, (signal) => Promise.all(wanted.map(async (incident) => {
      const texts = await deps.analyze(incident, signal);
      if (!texts) return;
      const analysis = { ...texts, at: now() };
      found.set(incident.id, analysis);
      await store.setAnalysis(incident.id, analysis);
    }))).catch((error: unknown) => warn('analysis_not_kept', error));
    return stored.map((i) => ({ ...i, analysis: found.get(i.id) ?? i.analysis }));
  }
}

/** CloudWatch reads metrics out of log lines of this form, so the Lambda needs no permission for them. */
function metricsLine(at: number, values: Record<string, number>): string {
  const Metrics = Object.keys(values).map((Name) => ({ Name }));
  return JSON.stringify({ _aws: { Timestamp: at, CloudWatchMetrics: [{ Namespace: 'NfmDashboard', Dimensions: [[]], Metrics }] }, ...values });
}
