// Runs the judge over the past days and counts what it would have sent, before a rule changes:
//   npm -w judge run replay -- --days 6.75 --out /tmp/replay.jsonl
// Only reads: the incidents are kept in memory. The flows are there for 7 days. Several processes
// read and observe the past, then one pass runs `run` once per collection, as production does. The
// output has no names; messages and incidents, which have them, go to `--out` only.
import { fork } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { entityRef } from '../../app/src/lib/analytics/entity-ranking';
import { getCollectionHistory, queryFlowsByBucket, recentBuckets } from '../../app/src/lib/ddb';
import { koreanDay } from '../../app/src/lib/incidents/delivery';
import type { Message } from '../../app/src/lib/incidents/text';
import type { IncidentEvent } from '../../app/src/lib/incidents/types';
import { parseMonitorsEnv } from '../../app/src/lib/monitors';
import type { FlowEdge } from '../../app/src/lib/types';
import { MemoryStore } from './memory-store';
import { look, named, run, type Look } from './run';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** The last 7 days have at most this many collections. */
const ALL = 2100;
/** Collections whose buckets are read before their turn. */
const AHEAD = 12;

/** A `Look` that can be sent to another process: the traffic of everything in it, no clusters and no figures. */
type Sent = Pick<Look, 'at' | 'observations' | 'observed' | 'compared'> & { cycleTs: string; traffic: [string, number][] };

const clusterOf = (monitor: string) => parseMonitorsEnv(process.env.MONITORS)[monitor] ?? null;

/** Reads and observes one part of the past. */
async function observePart(cycles: string[]): Promise<void> {
  const kept = new Map<string, Promise<{ flows: FlowEdge[]; keys: Set<string> }>>();
  const read = (bucket: string) => {
    let found = kept.get(bucket);
    if (!found) {
      found = queryFlowsByBucket(bucket).then((reports) => {
        const flows = named(reports);
        return { flows, keys: new Set(flows.flatMap((f) => [entityRef(f.a).key, entityRef(f.b).key])) };
      });
      kept.set(bucket, found);
    }
    return found;
  };
  for (const [i, cycleTs] of cycles.entries()) {
    for (const next of cycles.slice(i, i + AHEAD)) void read(recentBuckets(1, Date.parse(next))[0]);
    const buckets = recentBuckets(24, Date.parse(cycleTs));
    const seen = await look(cycleTs, async (bucket) => (await read(bucket)).flows, () => null);
    const keys = new Set((await Promise.all(buckets.slice(0, 12).map(read))).flatMap((b) => [...b.keys]));
    const { at, observations, observed, compared } = seen;
    process.send!({ cycleTs, at, observations, observed, compared, traffic: [...keys].map((key) => [key, seen.bytes(key)]) } satisfies Sent);
    for (const bucket of kept.keys()) if (bucket < buckets.at(-1)!) kept.delete(bucket);
  }
  process.disconnect();
}

function observeAll(cycles: string[], processes: number): Promise<Map<string, Sent>> {
  const seen = new Map<string, Sent>();
  const size = Math.ceil(cycles.length / processes);
  return Promise.all(Array.from({ length: processes }, (_, i) => new Promise<void>((done, fail) => {
    const child = fork(process.argv[1], ['--part', JSON.stringify(cycles.slice(i * size, (i + 1) * size))], { serialization: 'advanced' });
    child.on('message', (message) => { seen.set((message as Sent).cycleTs, message as Sent); });
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`part ${i} ended with ${code}`))));
  }))).then(() => seen);
}

const count = <T>(items: T[], keyOf: (item: T) => string) => {
  const counts: Record<string, number> = {};
  for (const item of items) counts[keyOf(item)] = (counts[keyOf(item)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort());
};

async function replay({ days, out, processes }: { days: number; out?: string; processes: number }): Promise<void> {
  const history = (await getCollectionHistory(ALL)).filter((c) => Date.parse(c.cycleTs) >= Date.now() - days * DAY);
  const seen = await observeAll(history.map((c) => c.cycleTs), processes);

  const store = new MemoryStore();
  const sent: { at: string; message: Message }[] = [];
  let analyses = 0;
  // One line per judgement is for the log of the Lambda.
  console.log = () => {};
  for (const [i, { cycleTs }] of history.entries()) {
    const now = Date.parse(cycleTs) + MIN;
    await run({
      now: () => now, sending: true, appUrl: 'https://dashboard', clusterOf, store, health: async () => ({}), write: () => {},
      history: async (n) => history.slice(Math.max(0, i + 1 - n), i + 1),
      look: async () => {
        const { traffic, ...rest } = seen.get(cycleTs)!;
        const bytes = new Map(traffic);
        return { ...rest, bytes: (key) => bytes.get(key) ?? 0, figures: () => ({ at: rest.at, targets: [], connections: [], nodes: [], azs: [] }) };
      },
      analyze: async () => { analyses += 1; return null; },
      publish: async (message) => { sent.push({ at: new Date(now).toISOString(), message }); },
    });
  }

  const incidents = [...store.incidents.values()];
  const events = [...store.events.values()];
  if (out) writeFileSync(out, [...sent, ...incidents, ...events].map((line) => JSON.stringify(line)).join('\n'));

  // The first day has no history: everything is new there.
  const from = new Date(Date.parse(history[0].cycleTs) + DAY).toISOString();
  const perDay = (n: number) => Math.round(n / (days - 1) * 10) / 10;
  const later = events.filter((e) => e.at >= from);
  const told = later.filter((e) => e.delivery === 'sent');
  const messages = sent.filter((s) => s.at >= from && !s.message.subject.includes('요약'));
  const isNew = (e: IncidentEvent) => e.kind === 'start';
  process.stdout.write(`${JSON.stringify({
    collections: history.length, from, messagesPerDay: perDay(messages.length), mostOnOneDay: Math.max(0, ...Object.values(count(messages, (m) => koreanDay(m.at)))),
    byDay: count(messages, (m) => koreanDay(m.at)), summaries: sent.length - sent.filter((s) => !s.message.subject.includes('요약')).length,
    eventsSentPerDay: Object.fromEntries(Object.entries(count(told, (e) => e.kind)).map(([kind, n]) => [kind, perDay(n)])),
    incidentsPerDay: perDay(later.filter(isNew).length), restartsPerDay: perDay(later.filter((e) => e.kind === 'restart').length),
    held: count(later.filter((e) => e.delivery === 'held'), (e) => `${e.kind} ${e.held}`), analysesPerDay: perDay(analyses),
    now: count(incidents, (i) => `${i.state}${i.told ? ' told' : ''}`),
  }, null, 2)}\n`);
}

const { values } = parseArgs({ options: {
  days: { type: 'string', default: '6.75' }, out: { type: 'string' }, processes: { type: 'string', default: '6' }, part: { type: 'string' },
} });
if (!process.env.MONITORS && !values.part) {
  // The monitors that the stack gives to the Lambda.
  process.env.MONITORS = JSON.parse(readFileSync(new URL('../../infra/cdk.json', import.meta.url), 'utf8')).context.nfmMonitors as string;
}
await (values.part ? observePart(JSON.parse(values.part) as string[]) : replay({ days: Number(values.days), out: values.out, processes: Number(values.processes) }));
