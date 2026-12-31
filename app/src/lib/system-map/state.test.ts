import { describe, expect, it } from 'vitest';
import { ANALYSIS_KINDS, type Decision } from '../chat/types';
import type { JudgeStatus } from '../incidents/types';
import { translate } from '../i18n/translate';
import en from '../i18n/translations/en.json';
import ko from '../i18n/translations/ko.json';
import { EDGES, FLOWS, NODE_IDS, type EdgeId, type NodeId } from './map';
import { askState, collectState, traceState, type AskEvent, type MapView, type SegmentText, type SystemPayload, type TracePayload } from './state';

const stats = { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 332 };
const archive = { errors: 0, iteratorAgeMs: 2400, incomingRecords: 332, freshnessSeconds: 330 };
const judge: JudgeStatus = {
  cycleTs: '2026-12-30T11:57:00.000Z', sending: true, waitingSince: null, lastMessageAt: '2026-12-30T10:00:00.000Z',
};

const payload = (over: {
  age?: number | null; stats?: Partial<typeof stats>; archive?: Partial<SystemPayload['archive']>; judge?: Partial<JudgeStatus> | null;
} = {}): SystemPayload => {
  const age = over.age === undefined ? 180 : over.age;
  return {
    checkedAt: '2026-12-30T12:00:00.000Z',
    collect: age === null
      ? { cycleTs: null, ageSeconds: null, stats: null }
      : { cycleTs: '2026-12-30T11:57:00.000Z', ageSeconds: age, stats: { ...stats, ...over.stats } },
    history: [],
    archive: { ...archive, ...over.archive },
    judge: over.judge === null ? null : { ...judge, ...over.judge },
  };
};
const view = (over?: Parameters<typeof payload>[0]) => collectState(payload(over), false);

const COLLECT_NODES: NodeId[] = ['scheduler', 'collector', 'nfmAgent', 'nfm', 'dnsLogs', 'dynamodb',
  'transform', 'firehose', 's3', 'judge', 'sns'];
const COLLECT_EDGES: EdgeId[] = ['scheduler-collector', 'nfmAgent-nfm', 'nfm-collector', 'dnsLogs-collector',
  'collector-dynamodb', 'dynamodb-transform', 'transform-firehose', 'firehose-s3',
  'scheduler-judge', 'dynamodb-judge', 'judge-sns'];
const text = (key: string, vars?: SegmentText['vars']): SegmentText => (vars ? { key, vars } : { key });
const texts = (v: MapView): SegmentText[] => [
  ...Object.values(v.nodes).map((n) => n.value),
  ...Object.values(v.steps).flatMap((s) => [s.value, s.note]),
].filter((t): t is SegmentText => t !== null);

describe('collectState', () => {
  it('shows the last collection and the archive delay when everything is in order', () => {
    const v = view();
    expect(v.steps).toEqual({
      start: { state: 'ok', value: text('system.v.sinceCollect', { min: 3 }), note: null },
      query: { state: 'ok', value: text('system.v.queries', { ok: 60, total: 60, rows: 332 }), note: null },
      store: { state: 'ok', value: text('system.v.stored'), note: null },
      archive: { state: 'ok', value: text('system.v.freshness', { s: 330 }), note: null },
      judge: { state: 'ok', value: text('system.v.sinceCollect', { min: 3 }), note: null },
      notify: { state: 'ok', value: text('system.v.sentHours', { n: 2 }), note: null },
    });
    expect(v.nodes.collector).toEqual({ state: 'ok', value: text('system.v.sinceCollect', { min: 3 }) });
    expect(v.nodes.scheduler).toEqual({ state: 'ok', value: null });
    expect(v.nodes.nfm).toEqual({ state: 'ok', value: text('system.v.queries', { ok: 60, total: 60, rows: 332 }) });
    expect(v.nodes.dynamodb).toEqual({ state: 'ok', value: text('system.v.stored') });
    expect(v.nodes.transform).toEqual({ state: 'ok', value: text('system.v.iteratorAge', { s: 2 }) });
    expect(v.nodes.firehose).toEqual({ state: 'ok', value: text('system.v.received', { n: 332 }) });
    expect(v.nodes.s3).toEqual({ state: 'ok', value: text('system.v.freshness', { s: 330 }) });
  });

  it('covers every node and edge; those outside the flow are unused and carry nothing', () => {
    for (const v of [view(), collectState(null, false)]) {
      expect(Object.keys(v.nodes).sort()).toEqual([...NODE_IDS].sort());
      expect(Object.keys(v.edges).sort()).toEqual(EDGES.map((e) => e.id).sort());
      expect(Object.keys(v.steps)).toEqual(FLOWS.collect.steps.map((s) => s.id));
      for (const id of NODE_IDS.filter((n) => !COLLECT_NODES.includes(n))) {
        expect(v.nodes[id], id).toEqual({ state: 'unused', value: null });
      }
      for (const { id } of EDGES.filter((e) => !COLLECT_EDGES.includes(e.id))) expect(v.edges[id], id).toBe('unused');
    }
  });

  it('nothing is recorded for the agent and the DNS logs, so they are never shown as measured', () => {
    const v = view();
    for (const id of ['nfmAgent', 'dnsLogs'] as const) expect(v.nodes[id]).toEqual({ state: 'unknown', value: null });
    expect(v.edges['nfmAgent-nfm']).toBe('unknown');
    expect(v.edges['dnsLogs-collector']).toBe('unknown');
  });

  it('900 s is ok, 901 s is delayed with system.note.stopped', () => {
    expect(view({ age: 900 }).steps.start).toEqual(
      { state: 'ok', value: text('system.v.sinceCollect', { min: 15 }), note: null });
    const late = view({ age: 901 });
    expect(late.steps.start).toEqual(
      { state: 'delayed', value: text('system.v.sinceCollect', { min: 15 }), note: text('system.note.stopped') });
    expect(late.nodes.scheduler.state).toBe('delayed');
    expect(late.nodes.collector.state).toBe('delayed');
    expect(late.edges['scheduler-collector']).toBe('delayed');
  });

  it('when start is delayed, query and store are unknown and carry system.note.lastCycle', () => {
    const v = view({ age: 3600, stats: { failed: 1, succeeded: 59 } });
    const note = text('system.note.lastCycle');
    expect(v.steps.query).toEqual({ state: 'unknown', value: text('system.v.partialFail', { n: 1 }), note });
    expect(v.steps.store).toEqual({ state: 'unknown', value: text('system.v.stored'), note });
    // The drawing has no room for the note, so its nodes drop the old values.
    expect(v.nodes.nfm).toEqual({ state: 'unknown', value: null });
    expect(v.nodes.dynamodb).toEqual({ state: 'unknown', value: null });
    expect(v.edges['nfm-collector']).toBe('unknown');
    expect(v.edges['collector-dynamodb']).toBe('unknown');
  });

  it('1 failed query of 60 is delayed with the count; 0 succeeded is failed', () => {
    const partial = view({ stats: { succeeded: 59, failed: 1 } });
    expect(partial.steps.query).toEqual({ state: 'delayed', value: text('system.v.partialFail', { n: 1 }), note: null });
    expect(partial.nodes.nfm).toEqual(
      { state: 'delayed', value: text('system.v.queries', { ok: 59, total: 60, rows: 332 }) });
    expect(partial.edges['nfm-collector']).toBe('delayed');
    expect(partial.steps.store.state).toBe('ok');

    const none = view({ stats: { succeeded: 0, failed: 60, rows: 0 } });
    expect(none.steps.query).toEqual(
      { state: 'failed', value: text('system.v.queries', { ok: 0, total: 60, rows: 0 }), note: null });
    expect(none.nodes.nfm.state).toBe('failed');
  });

  it('retries are shown but do not change the state', () => {
    const v = view({ stats: { throttled: 3 } });
    expect(v.steps.query).toEqual({ state: 'ok',
      value: text('system.v.queries', { ok: 60, total: 60, rows: 332 }), note: text('system.v.retries', { n: 3 }) });
    expect(view({ stats: { throttled: 3, succeeded: 58, failed: 2 } }).steps.query).toEqual({ state: 'delayed',
      value: text('system.v.partialFail', { n: 2 }), note: text('system.v.retries', { n: 3 }) });
  });

  it('a null archive value is unknown, not ok: errors 0 with iteratorAgeMs null is unknown', () => {
    const v = view({ archive: { iteratorAgeMs: null } });
    expect(v.nodes.transform).toEqual({ state: 'unknown', value: null });
    expect(v.edges['dynamodb-transform']).toBe('unknown');
    expect(v.steps.archive).toEqual({ state: 'unknown', value: null, note: null });

    const all = view({ archive: { errors: null, iteratorAgeMs: null, incomingRecords: null, freshnessSeconds: null } });
    for (const id of ['transform', 'firehose', 's3'] as const) {
      expect(all.nodes[id], id).toEqual({ state: 'unknown', value: null });
    }
    expect(view({ archive: { errors: null } }).nodes.transform.state).toBe('unknown');
  });

  it('errors 1 is failed even when the iterator age is missing', () => {
    const v = view({ archive: { errors: 1, iteratorAgeMs: null } });
    const value = text('system.v.errors', { n: 1 });
    expect(v.nodes.transform).toEqual({ state: 'failed', value });
    expect(v.steps.archive).toEqual({ state: 'failed', value, note: null });
  });

  it('an iterator age over 900 s is delayed, also without the error count', () => {
    expect(view({ archive: { iteratorAgeMs: 900_000 } }).nodes.transform.state).toBe('ok');
    for (const errors of [0, null]) {
      expect(view({ archive: { errors, iteratorAgeMs: 901_000 } }).nodes.transform).toEqual(
        { state: 'delayed', value: text('system.v.iteratorAge', { s: 901 }) });
    }
  });

  it('0 incoming records is delayed; freshness 901 s is delayed', () => {
    const none = view({ archive: { incomingRecords: 0 } });
    expect(none.nodes.firehose).toEqual({ state: 'delayed', value: text('system.v.received', { n: 0 }) });
    expect(none.edges['transform-firehose']).toBe('delayed');
    expect(none.steps.archive).toEqual({ state: 'delayed', value: text('system.v.received', { n: 0 }), note: null });

    expect(view({ archive: { freshnessSeconds: 900 } }).nodes.s3.state).toBe('ok');
    const old = view({ archive: { freshnessSeconds: 901 } });
    expect(old.nodes.s3).toEqual({ state: 'delayed', value: text('system.v.freshness', { s: 901 }) });
    expect(old.edges['firehose-s3']).toBe('delayed');
    expect(old.steps.archive.state).toBe('delayed');
  });

  it('the archive step takes failed before delayed before unknown', () => {
    expect(view({ archive: { errors: 2, freshnessSeconds: 901 } }).steps.archive.state).toBe('failed');
    expect(view({ archive: { incomingRecords: null, freshnessSeconds: 901 } }).steps.archive.state).toBe('delayed');
  });

  it('failed=true makes every collect node unknown even when an earlier payload is given', () => {
    for (const v of [collectState(payload(), true), collectState(null, true), collectState(null, false)]) {
      for (const id of COLLECT_NODES) expect(v.nodes[id], id).toEqual({ state: 'unknown', value: null });
      for (const id of COLLECT_EDGES) expect(v.edges[id], id).toBe('unknown');
      for (const s of Object.values(v.steps)) expect(s).toEqual({ state: 'unknown', value: null, note: null });
    }
  });

  it('no collection record yet: start is unknown, not delayed', () => {
    const v = view({ age: null });
    for (const id of ['start', 'query', 'store']) {
      expect(v.steps[id], id).toEqual({ state: 'unknown', value: null, note: null });
    }
    for (const id of ['scheduler', 'collector', 'nfm', 'dynamodb'] as const) {
      expect(v.nodes[id], id).toEqual({ state: 'unknown', value: null });
    }
    // The archive metrics are read on their own and still count.
    expect(v.steps.archive.state).toBe('ok');
  });

  it('the judge is late when it is more than 15 minutes behind the collection', () => {
    const at = (cycleTs: string | null) => view({ judge: { cycleTs } });
    // The collection of 11:57.
    expect(at('2026-12-30T11:42:00.000Z').steps.judge)
      .toEqual({ state: 'ok', value: text('system.v.sinceCollect', { min: 18 }), note: null });
    const late = at('2026-12-30T11:41:59.000Z');
    const value = text('system.v.sinceCollect', { min: 18 });
    expect(late.steps.judge).toEqual({ state: 'delayed', value, note: text('system.note.judgeBehind') });
    expect(late.nodes.judge).toEqual({ state: 'delayed', value });
    expect([late.edges['scheduler-judge'], late.edges['dynamodb-judge']]).toEqual(['delayed', 'delayed']);
    // What the late judge would send is not known. The collection itself is in order.
    expect(late.steps.notify)
      .toEqual({ state: 'unknown', value: text('system.v.sentHours', { n: 2 }), note: text('system.note.lastJudged') });
    expect(late.nodes.sns).toEqual({ state: 'unknown', value: null });
    expect(late.edges['judge-sns']).toBe('unknown');
    expect(late.nodes.scheduler.state).toBe('ok');
    expect(late.nodes.dynamodb.state).toBe('ok');
  });

  it('a judge that keeps up with a late collection says nothing about now', () => {
    const v = view({ age: 3600 });
    expect(v.steps.judge).toEqual({ state: 'unknown', value: text('system.v.sinceCollect', { min: 3 }), note: text('system.note.lastCycle') });
    expect(v.nodes.judge).toEqual({ state: 'unknown', value: null });
    expect(v.steps.notify.state).toBe('unknown');
    expect(view({ age: 3600, judge: { cycleTs: '2026-12-30T11:00:00.000Z' } }).steps.judge.state).toBe('delayed');
  });

  it('a judge that never ran or could not be read is unknown, and so are its messages', () => {
    const nothing = { state: 'unknown', value: null, note: null };
    for (const v of [view({ judge: null }), view({ judge: { cycleTs: null, sending: false, lastMessageAt: null } }), view({ age: null })]) {
      expect([v.steps.judge, v.steps.notify]).toEqual([nothing, nothing]);
      expect([v.nodes.judge, v.nodes.sns]).toEqual([{ state: 'unknown', value: null }, { state: 'unknown', value: null }]);
    }
    // The rest of the flow is read on its own.
    expect(view({ judge: null }).steps.store.state).toBe('ok');
    // A server of the version before does not send it at all.
    const { judge: _, ...before } = payload();
    expect(collectState(before as SystemPayload, false).steps.judge).toEqual(nothing);
  });

  it('switched off, the messages are not used, whatever waited before', () => {
    const v = view({ judge: { sending: false, waitingSince: '2026-12-30T11:00:00.000Z' } });
    const off = text('system.v.sendingOff');
    expect(v.steps.notify).toEqual({ state: 'unused', value: off, note: null });
    expect(v.nodes.sns).toEqual({ state: 'unused', value: off });
    expect(v.edges['judge-sns']).toBe('unused');
    expect(v.steps.judge.state).toBe('ok');
  });

  it('a message that waits for more than 10 minutes is late, also with a late judge', () => {
    const waiting = (waitingSince: string, cycleTs = judge.cycleTs) => view({ judge: { waitingSince, cycleTs } }).steps.notify;
    const value = text('system.v.messageWaits', { min: 10 });
    expect(waiting('2026-12-30T11:50:00.000Z')).toEqual({ state: 'ok', value, note: null });
    expect(waiting('2026-12-30T11:49:59.000Z')).toEqual({ state: 'delayed', value, note: null });
    expect(waiting('2026-12-30T11:49:59.000Z', '2026-12-30T11:00:00.000Z').state).toBe('delayed');
    expect(view({ judge: { waitingSince: '2026-12-30T11:49:59.000Z' } }).nodes.sns).toEqual({ state: 'delayed', value });
  });

  it.each([
    ['2026-12-30T12:00:10.000Z', 'sentMinutes', 0], ['2026-12-30T11:00:01.000Z', 'sentMinutes', 59],
    ['2026-12-30T11:00:00.000Z', 'sentHours', 1], ['2026-12-28T12:00:01.000Z', 'sentHours', 47],
    ['2026-12-28T12:00:00.000Z', 'sentDays', 2],
  ])('a message sent at %s reads %s %s', (lastMessageAt, key, n) => {
    expect(view({ judge: { lastMessageAt } }).steps.notify.value).toEqual(text(`system.v.${key}`, { n }));
  });

  it('says so when no message was sent yet', () => {
    expect(view({ judge: { lastMessageAt: null } }).steps.notify)
      .toEqual({ state: 'ok', value: text('system.v.neverSent'), note: null });
  });

  it('every text is translated and gets all its placeholders', () => {
    const views = [view({ judge: { sending: false } }), view({ judge: { waitingSince: '2026-12-30T11:50:00.000Z' } }),
      view({ judge: { lastMessageAt: null } }), view({ judge: { cycleTs: '2026-12-30T11:00:00.000Z', lastMessageAt: '2026-12-01T00:00:00.000Z' } }),
      view({ judge: { lastMessageAt: '2026-12-30T11:50:00.000Z' } }),
      view({ age: 901, stats: { throttled: 1 } }), view({ stats: { failed: 1, succeeded: 59 } }),
      view({ archive: { errors: 1 } }), view({ archive: { incomingRecords: 0 } }), view({ stats: { throttled: 1 } }),
      done(), done({ flows: { cached: true } }), done({ cloudwatch: { cached: true } }),
      done({ flows: { cached: true }, cloudwatch: { cached: true } })];
    for (const lang of ['ko', 'en'] as const) {
      for (const t of views.flatMap(texts)) {
        const filled = translate(lang, t.key, t.vars);
        expect(filled, t.key).not.toBe(t.key);
        expect(filled, t.key).not.toContain('{');
      }
    }
  });
});

const TRACE_NODES: NodeId[] = ['browser', 'cloudfront', 'alb', 'app', 'dynamodb', 'cloudwatch'];
const TRACE_EDGES: EdgeId[] = ['browser-cloudfront', 'cloudfront-alb', 'alb-app', 'app-dynamodb', 'app-cloudwatch'];
const REQUEST_NODES = TRACE_NODES.slice(0, 4);
const REQUEST_EDGES = TRACE_EDGES.slice(0, 3);

function done(over: {
  totalMs?: number; pop?: string | null; serverMs?: number; record?: Partial<TracePayload['record']>;
  flows?: Partial<TracePayload['flows']>; cloudwatch?: Partial<TracePayload['cloudwatch']>;
} = {}): MapView {
  return traceState({
    status: 'done',
    totalMs: over.totalMs ?? 250.4,
    pop: over.pop === undefined ? 'ICN57-P1' : over.pop,
    server: {
      serverMs: over.serverMs ?? 180,
      record: { ok: true, ms: 12, ...over.record },
      flows: { ok: true, ms: 170, cached: false, ...over.flows },
      cloudwatch: { ok: true, ms: 90, cached: false, ...over.cloudwatch },
    },
  });
}

describe('traceState', () => {
  it('shows each time, the cache and the location of a finished request', () => {
    const v = done();
    const onePod = text('system.note.onePod');
    expect(v.steps).toEqual({
      connect: { state: 'ok', value: text('system.v.network', { ms: 70 }), note: text('system.v.pop', { pop: 'ICN57-P1' }) },
      cache: { state: 'ok', value: text('system.v.cacheMiss'), note: onePod },
      read: { state: 'ok', value: text('system.v.ms', { ms: 170 }), note: null },
      respond: { state: 'ok', value: text('system.v.ms', { ms: 250 }), note: null },
    });
    expect(v.nodes.browser).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 250 }) });
    expect(v.nodes.cloudfront).toEqual({ state: 'ok', value: text('system.v.pop', { pop: 'ICN57-P1' }) });
    expect(v.nodes.alb).toEqual({ state: 'ok', value: text('system.v.network', { ms: 70 }) });
    expect(v.nodes.app).toEqual({ state: 'ok', value: text('system.v.server', { ms: 180 }) });
    expect(v.nodes.dynamodb).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 170 }) });
    expect(v.nodes.cloudwatch).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 90 }) });
    for (const id of TRACE_EDGES) expect(v.edges[id], id).toBe('ok');
  });

  it('network time is total minus server, never below 0', () => {
    expect(done({ totalMs: 500, serverMs: 120 }).steps.connect.value).toEqual(text('system.v.network', { ms: 380 }));
    expect(done({ totalMs: 100, serverMs: 120 }).steps.connect.value).toEqual(text('system.v.network', { ms: 0 }));
  });

  it('a slow collection record is the DynamoDB time also when the flows are cached', () => {
    const v = done({ totalMs: 4060, serverMs: 4005, record: { ms: 4000 }, flows: { cached: true, ms: 1 },
      cloudwatch: { cached: true, ms: 0 } });
    const slow = text('system.v.ms', { ms: 4000 });
    expect(v.nodes.dynamodb).toEqual({ state: 'ok', value: slow });
    expect(v.steps.read).toEqual({ state: 'ok', value: slow, note: text('system.note.bothCached') });
    // Network and server add up to the total.
    expect(v.nodes.alb.value).toEqual(text('system.v.network', { ms: 55 }));
    expect(v.nodes.app.value).toEqual(text('system.v.server', { ms: 4005 }));
    expect(v.nodes.browser.value).toEqual(text('system.v.ms', { ms: 4060 }));
  });

  // [flows cached, CloudWatch cached, ms of the read step, its note]
  it.each([
    [false, false, 170, null],
    [true, false, 90, text('system.note.flowsCached')],
    [false, true, 170, text('system.note.metricsCached')],
    [true, true, 12, text('system.note.bothCached')],
  ])('the read step takes as long as its slowest read (flows cached %s, CloudWatch cached %s)', (db, cw, ms, note) => {
    const v = done({ flows: { cached: db, ms: db ? 0 : 170 }, cloudwatch: { cached: cw } });
    expect(v.steps.read).toEqual({ state: 'ok', value: text('system.v.ms', { ms }), note });
    // The collection record is read every time, so DynamoDB always has a time.
    expect(v.nodes.dynamodb.value).toEqual(text('system.v.ms', { ms: db ? 12 : 170 }));
    expect(v.nodes.cloudwatch).toEqual(
      { state: 'ok', value: cw ? text('system.v.cacheUsed') : text('system.v.ms', { ms: 90 }) });
    expect(v.edges['app-cloudwatch']).toBe('ok');
    expect(v.steps.cache.value).toEqual(text(db ? 'system.v.cacheHit' : 'system.v.cacheMiss'));
  });

  it('a slow check for a new collection counts for DynamoDB also when the flows are then reused', () => {
    expect(done({ flows: { cached: true, ms: 900 } }).nodes.dynamodb.value).toEqual(text('system.v.ms', { ms: 900 }));
  });

  it('a reused CloudWatch answer is not the step time', () => {
    const v = done({ flows: { ms: 40 }, cloudwatch: { ms: 90, cached: true } });
    expect(v.steps.read.value).toEqual(text('system.v.ms', { ms: 40 }));
  });

  it('a failed source is failed without a value, and so is the read step', () => {
    for (const read of ['record', 'flows', 'cloudwatch'] as const) {
      const v = done({ [read]: { ok: false } });
      const source = read === 'cloudwatch' ? 'cloudwatch' : 'dynamodb';
      const other = source === 'dynamodb' ? 'cloudwatch' : 'dynamodb';
      expect(v.nodes[source], read).toEqual({ state: 'failed', value: null });
      expect(v.edges[`app-${source}`]).toBe('failed');
      expect(v.steps.read).toEqual({ state: 'failed', value: null, note: null });
      expect(v.nodes[other].state).toBe('ok');
      expect(v.edges[`app-${other}`]).toBe('ok');
    }
  });

  it('running: the path from browser to app is active', () => {
    const v = traceState({ status: 'running' });
    expect(v.steps.connect).toEqual({ state: 'active', value: null, note: null });
    for (const id of REQUEST_NODES) expect(v.nodes[id], id).toEqual({ state: 'active', value: null });
    for (const id of REQUEST_EDGES) expect(v.edges[id], id).toBe('active');
    for (const id of ['cache', 'read', 'respond']) expect(v.steps[id].state, id).toBe('idle');
    for (const id of ['dynamodb', 'cloudwatch'] as const) expect(v.nodes[id].state, id).toBe('idle');
  });

  it('failed: connect is failed and the rest unknown', () => {
    const v = traceState({ status: 'failed' });
    expect(v.steps.connect).toEqual({ state: 'failed', value: null, note: null });
    for (const id of REQUEST_NODES) expect(v.nodes[id], id).toEqual({ state: 'failed', value: null });
    for (const id of REQUEST_EDGES) expect(v.edges[id], id).toBe('failed');
    for (const id of ['cache', 'read', 'respond']) {
      expect(v.steps[id], id).toEqual({ state: 'unknown', value: null, note: null });
    }
    for (const id of ['dynamodb', 'cloudwatch'] as const) expect(v.nodes[id].state, id).toBe('unknown');
    for (const id of ['app-dynamodb', 'app-cloudwatch'] as const) expect(v.edges[id], id).toBe('unknown');
  });

  it('idle: every node of the flow is idle', () => {
    const v = traceState({ status: 'idle' });
    for (const id of TRACE_NODES) expect(v.nodes[id], id).toEqual({ state: 'idle', value: null });
    for (const id of TRACE_EDGES) expect(v.edges[id], id).toBe('idle');
    for (const s of Object.values(v.steps)) expect(s).toEqual({ state: 'idle', value: null, note: null });
  });

  it('Cognito and Athena are unused', () => {
    const views = [done(), traceState({ status: 'idle' }), traceState({ status: 'running' }),
      traceState({ status: 'failed' })];
    for (const v of views) {
      for (const id of NODE_IDS.filter((n) => !TRACE_NODES.includes(n))) {
        expect(v.nodes[id], id).toEqual({ state: 'unused', value: null });
      }
      for (const { id } of EDGES.filter((e) => !TRACE_EDGES.includes(e.id))) expect(v.edges[id], id).toBe('unused');
      expect(Object.keys(v.steps)).toEqual(FLOWS.trace.steps.map((s) => s.id));
    }
  });

  it('a missing x-amz-cf-pop shows no location', () => {
    const v = done({ pop: null });
    expect(v.steps.connect.note).toBeNull();
    expect(v.nodes.cloudfront).toEqual({ state: 'ok', value: null });
  });
});

const ASK_NODES: NodeId[] = ['browser', 'cloudfront', 'alb', 'app', 'decider', 'dynamodb', 'cloudwatch', 'gateway',
  'bedrock', 'toolNetwork', 'toolNfm', 'toolDdb'];
const NFM_TOOL = 'nfm-mcp-target___list_monitors';
const DDB_TOOL = 'ddb-mcp-target___get_top_talkers';

const sent: AskEvent = { type: 'sent', at: 0 };
const status = (at: number, stage: string): AskEvent => ({ type: 'status', stage, at });
const ready = (at: number): AskEvent => ({ type: 'tools_ready', count: 27, ms: 400, cached: false, at });
const end = (at: number, name: string, ok: boolean, ms: number): AskEvent =>
  ({ type: 'tool_end', name, ok, delivered: true, ms, at });
/** A call that the Gateway did not deliver. */
const lost = (at: number, name: string, ms = 120): AskEvent =>
  ({ type: 'tool_end', name, ok: false, delivered: false, ms, at });
const chunk = (at: number): AskEvent => ({ type: 'chunk', at });
const finished = (at: number): AskEvent =>
  ({ type: 'done', at, model: 'm', usedTools: [NFM_TOOL] });
const broken = (at: number): AskEvent => ({ type: 'error', reason: 'cut', at });
const stopped = (at: number): AskEvent => ({ type: 'stopped', at });

/** The ids of the nodes, edges and steps in a state. */
const inState = (v: MapView, state: string) => [
  ...Object.entries(v.nodes).filter(([, n]) => n.state === state).map(([id]) => id),
  ...Object.entries(v.edges).filter(([, s]) => s === state).map(([id]) => id),
  ...Object.entries(v.steps).filter(([, s]) => s.state === state).map(([id]) => `step:${id}`),
].sort();

const PATH = ['alb', 'alb-app', 'app', 'browser', 'browser-cloudfront', 'cloudfront', 'cloudfront-alb'];
const PREPARING = ['app', 'app-gateway', 'gateway', 'step:prepare'];
const THINKING = ['app', 'app-bedrock', 'bedrock', 'step:think'];
const ANSWERING = [...PATH, 'app-bedrock', 'bedrock', 'step:answer'].sort();

describe('askState', () => {
  // A question with two tools, the second failing, and text before the first tool.
  const recorded: AskEvent[] = [sent, status(20, 'connecting'), ready(450), chunk(2100),
    status(2500, `tool:${NFM_TOOL}`), end(3700, NFM_TOOL, true, 1200), status(3710, `tool:${DDB_TOOL}`),
    end(4000, DDB_TOOL, false, 290), status(4001, 'analyzing'), chunk(8500), chunk(8600), finished(12_400)];
  const after = (n: number) => askState(recorded.slice(0, n));

  it('follows a recorded question with two tools, one of them failing, state by state', () => {
    const active = [
      [...PATH, 'step:send'].sort(),
      PREPARING,
      THINKING,
      ANSWERING,
      ['app-gateway', 'gateway', 'gateway-toolNfm', 'step:tool', 'toolNfm'],
      [],
      ['app-gateway', 'gateway', 'gateway-toolDdb', 'step:tool', 'toolDdb'],
      [],
      THINKING,
      ANSWERING,
      ANSWERING,
      [],
    ];
    active.forEach((ids, i) => expect(inState(after(i + 1), 'active'), `after ${recorded[i].type} ${i}`).toEqual(ids));

    expect(after(2).steps.prepare.value).toEqual(text('system.v.toolList'));
    expect(after(2).nodes.gateway.value).toEqual(text('system.v.toolList'));
    expect(after(3).steps.prepare).toEqual({ state: 'ok', value: text('system.v.toolCount', { n: 27 }), note: null });
    expect(after(3).nodes.gateway.value).toEqual(text('system.v.ms', { ms: 400 }));
    expect(after(5).nodes.toolNfm.value).toEqual(text('system.v.tool', { name: 'list_monitors' }));
    expect(after(5).steps.tool.value).toEqual(text('system.v.tool', { name: 'list_monitors' }));
    expect(after(6).nodes.toolNfm).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 1200 }) });
    expect(after(6).edges['gateway-toolNfm']).toBe('ok');

    const failed = after(8);
    expect(failed.nodes.toolDdb).toEqual({ state: 'failed', value: text('system.v.ms', { ms: 290 }) });
    expect(failed.edges['gateway-toolDdb']).toBe('failed');
    expect(failed.steps.tool).toEqual({ state: 'failed', value: text('system.v.ms', { ms: 290 }), note: null });
    expect(failed.nodes.toolNfm.state).toBe('ok');

    const v = after(recorded.length);
    expect(inState(v, 'failed')).toEqual(['gateway-toolDdb', 'step:tool', 'toolDdb']);
    // What the question never used.
    expect(v.nodes.toolNetwork).toEqual({ state: 'unused', value: null });
    expect(v.edges['gateway-toolNetwork']).toBe('unused');
    expect(v.steps.answer).toEqual({ state: 'ok', value: text('system.v.seconds', { s: 12.4 }),
      note: text('system.v.firstChunk', { s: 2.1 }) });
    expect(v.nodes.browser.value).toEqual(text('system.v.seconds', { s: 12.4 }));

    const row = (at: number, t: SegmentText, ok: boolean, ms: number | null = null) => ({ at, text: t, ok, ms });
    const think = text('system.step.ask.think');
    const reply = text('system.step.ask.answer');
    expect(v.log).toEqual([
      row(0, text('system.step.ask.send'), true),
      row(20, text('system.v.toolList'), true, 400),
      row(450, think, true),
      row(2100, reply, true),
      row(2500, text('system.v.tool', { name: 'list_monitors' }), true, 1200),
      row(3710, text('system.v.tool', { name: 'get_top_talkers' }), false, 290),
      row(4001, think, true),
      row(8500, reply, true),
    ]);
    // The step under way has no result yet.
    expect(after(5).log.at(-1)).toEqual({ at: 2500, text: text('system.v.tool', { name: 'list_monitors' }),
      ok: null, ms: null });
  });

  it('before a question every part of the flow is idle and the rest unused', () => {
    const v = askState([]);
    for (const id of NODE_IDS) {
      expect(v.nodes[id], id).toEqual({ state: ASK_NODES.includes(id) ? 'idle' : 'unused', value: null });
    }
    expect(Object.keys(v.steps)).toEqual(FLOWS.ask.steps.map((s) => s.id));
    for (const s of Object.values(v.steps)) expect(s).toEqual({ state: 'idle', value: null, note: null });
    expect(v.log).toEqual([]);
  });

  it('while the model thinks after tools_ready the gateway is ok, not active', () => {
    const v = askState([sent, status(1, 'connecting'), ready(2)]);
    expect(v.nodes.gateway.state).toBe('ok');
    expect(v.edges['app-gateway']).toBe('ok');
    expect(v.nodes.bedrock.state).toBe('active');
  });

  it('after fallback the gateway stays failed while the model answers without tools', () => {
    const events = [sent, status(1, 'connecting'), status(2, 'fallback')];
    const v = askState(events);
    expect(inState(v, 'failed')).toEqual(['app-gateway', 'gateway', 'step:prepare']);
    expect(inState(v, 'active')).toEqual(THINKING);
    expect(v.steps.prepare.value).toEqual(text('system.v.noTools'));
    expect(v.log[1]).toEqual({ at: 1, text: text('system.v.noTools'), ok: false, ms: null });
    const after = askState([...events, chunk(3), finished(4)]);
    expect(inState(after, 'failed')).toEqual(['app-gateway', 'gateway', 'step:prepare']);
    expect(after.steps.tool.state).toBe('unused');
  });

  it('a tool of an unknown target lights the gateway only', () => {
    const events = [sent, status(1, 'connecting'), ready(2), status(3, 'tool:other___thing')];
    const v = askState(events);
    expect(inState(v, 'active')).toEqual(['app-gateway', 'gateway', 'step:tool']);
    expect(v.steps.tool.value).toEqual(text('system.v.tool', { name: 'thing' }));
    const ended = askState([...events, end(4, 'other___thing', false, 7)]);
    expect(ended.steps.tool.state).toBe('failed');
    expect(ended.nodes.gateway.state).toBe('ok');
  });

  it('the first chunk gives the time to the first text; later chunks do not change it', () => {
    const events = [sent, status(1, 'connecting'), ready(2), chunk(2149)];
    const first = askState(events);
    const value = text('system.v.firstChunk', { s: 2.1 });
    expect(first.steps.answer.value).toEqual(value);
    expect(first.nodes.browser.value).toEqual(value);
    expect(askState([...events, chunk(5000), chunk(9000)])).toEqual(first);
    // Not even when a tool runs between the two texts.
    const later = askState([...events, status(3000, `tool:${NFM_TOOL}`), end(4000, NFM_TOOL, true, 1), chunk(5000)]);
    expect(later.steps.answer.value).toEqual(value);
  });

  it('keepalive and unknown stages change nothing', () => {
    for (const n of [1, 2, 3, 5, recorded.length]) {
      const events = recorded.slice(0, n);
      expect(askState([...events, status(20_000, 'keepalive'), status(20_001, 'something-new')])).toEqual(after(n));
    }
  });

  it('no active segment remains after done, error or stopped', () => {
    for (let n = 1; n < recorded.length; n++) {
      for (const last of [finished(20_000), broken(20_000), stopped(20_000)]) {
        const v = askState([...recorded.slice(0, n), last]);
        expect(inState(v, 'active'), `${last.type} after ${n}`).toEqual([]);
        expect(inState(v, 'idle'), `${last.type} after ${n}`).toEqual([]);
        if (last.type !== 'stopped') expect(v.log.filter((r) => r.ok === null)).toEqual([]);
      }
    }
  });

  it('a stopped question fails nothing: what was in progress has no result, and its step says why', () => {
    const v = askState([...recorded.slice(0, 5), stopped(3000)]);
    expect(inState(v, 'failed')).toEqual([]);
    expect(v.steps.tool).toEqual({ state: 'unknown', value: text('system.v.tool', { name: 'list_monitors' }),
      note: text('system.v.stopped') });
    expect(v.nodes.toolNfm.state).toBe('unknown');
    expect(v.nodes.toolDdb).toEqual({ state: 'unknown', value: null });
    expect(v.nodes.bedrock.state).toBe('ok');
    // The text before the tool was not the whole answer.
    expect(v.steps.answer).toEqual({ state: 'unknown', value: text('system.v.firstChunk', { s: 2.1 }), note: null });
    expect(v.log.map((r) => r.ok)).toEqual([true, true, true, null, null]);
    // A tool that had failed before stays failed.
    expect(inState(askState([...recorded.slice(0, 9), stopped(5000)]), 'failed'))
      .toEqual(['gateway-toolDdb', 'step:tool', 'toolDdb']);
  });

  it('an error fails what was in progress; what was not reached is unknown', () => {
    const v = askState([...recorded.slice(0, 5), broken(3000)]);
    // The text before the tool was not the whole answer.
    expect(inState(v, 'failed'))
      .toEqual(['app-gateway', 'gateway', 'gateway-toolNfm', 'step:answer', 'step:tool', 'toolNfm']);
    expect(v.nodes.toolDdb).toEqual({ state: 'unknown', value: null });
    expect(v.log.at(-1)!.ok).toBe(false);
  });

  it('error before any status fails the path from browser to app', () => {
    const v = askState([sent, { type: 'error', reason: 'auth', at: 30 }]);
    expect(inState(v, 'failed')).toEqual([...PATH, 'step:send'].sort());
    expect(inState(v, 'unknown')).toContain('step:prepare');
  });

  it('a second call of the same tool keeps the last result and both log rows', () => {
    const v = askState([sent, status(1, 'connecting'), ready(2),
      status(3, `tool:${DDB_TOOL}`), end(10, DDB_TOOL, false, 7), status(11, 'analyzing'),
      status(12, `tool:${DDB_TOOL}`), end(32, DDB_TOOL, true, 20)]);
    expect(v.nodes.toolDdb).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 20 }) });
    expect(v.edges['gateway-toolDdb']).toBe('ok');
    expect(v.steps.tool.state).toBe('ok');
    const name = text('system.v.tool', { name: 'get_top_talkers' });
    expect(v.log.filter((r) => r.text.key === 'system.v.tool'))
      .toEqual([{ at: 3, text: name, ok: false, ms: 7 }, { at: 12, text: name, ok: true, ms: 20 }]);
  });

  const NET_TOOL = 'network-mcp-target___list_vpcs';
  const OTHER_NFM_TOOL = 'nfm-mcp-target___get_monitor';
  /** A prepared question followed by one call per [tool, ok], all in one turn. */
  const calls = (...results: [name: string, ok: boolean][]): AskEvent[] => [sent, status(1, 'connecting'), ready(2),
    ...results.flatMap(([name, ok], i) => [status(10 + i * 10, `tool:${name}`), end(15 + i * 10, name, ok, 5)])];

  it('a working tool of another target does not hide a failed one', () => {
    const v = askState(calls([NFM_TOOL, false], [DDB_TOOL, true]));
    expect(v.steps.tool.state).toBe('failed');
    expect(v.nodes.toolNfm.state).toBe('failed');
    expect(v.edges['gateway-toolNfm']).toBe('failed');
    expect(v.nodes.toolDdb.state).toBe('ok');
    expect(v.edges['gateway-toolDdb']).toBe('ok');
    expect(askState([...calls([NFM_TOOL, false], [DDB_TOOL, true]), finished(99)]).steps.tool.state).toBe('failed');
  });

  it('a working tool does not hide a failed tool of the same target', () => {
    const v = askState(calls([NFM_TOOL, false], [OTHER_NFM_TOOL, true]));
    expect(v.nodes.toolNfm.state).toBe('failed');
    expect(v.edges['gateway-toolNfm']).toBe('failed');
    expect(v.steps.tool.state).toBe('failed');
    expect(v.log.filter((r) => r.text.key === 'system.v.tool').map((r) => r.ok)).toEqual([false, true]);
  });

  it('a retry of the same tool that works clears its failure, and only its own', () => {
    // The model only knows of a failure in its next turn.
    const again = [status(40, 'analyzing'), status(41, `tool:${NFM_TOOL}`), end(50, NFM_TOOL, true, 9)];
    const v = askState([...calls([NFM_TOOL, false]), ...again]);
    expect(v.nodes.toolNfm.state).toBe('ok');
    expect(v.edges['gateway-toolNfm']).toBe('ok');
    expect(v.steps.tool.state).toBe('ok');
    const other = askState([...calls([NFM_TOOL, false], [NET_TOOL, false]), ...again]);
    expect(other.nodes.toolNfm.state).toBe('ok');
    expect(other.nodes.toolNetwork.state).toBe('failed');
    expect(other.steps.tool.state).toBe('failed');
  });

  it('a failed tool of an unknown target counts for the step', () => {
    expect(askState(calls(['other___thing', false], [DDB_TOOL, true])).steps.tool.state).toBe('failed');
  });

  it('two tools of one turn have no think row between them', () => {
    const v = askState([...calls([NFM_TOOL, true], [DDB_TOOL, true]), status(40, 'analyzing')]);
    expect(v.log.map((r) => r.text.key)).toEqual(['system.step.ask.send', 'system.v.toolList',
      'system.step.ask.think', 'system.v.tool', 'system.v.tool', 'system.step.ask.think']);
    expect(inState(v, 'active')).toEqual(THINKING);
  });

  describe('two tools at the same time', () => {
    const begun = (at: number, name: string, call: number): AskEvent => ({ type: 'status', stage: `tool:${name}`, call, at });
    const ended = (at: number, name: string, call: number, ok = true): AskEvent => ({ ...end(at, name, ok, at - 10), call } as AskEvent);
    const both = [...calls(), begun(10, NFM_TOOL, 0), begun(11, DDB_TOOL, 1)];
    const tools = (v: ReturnType<typeof askState>) => v.log.filter((r) => r.text.key === 'system.v.tool').map((r) => [r.ok, r.ms]);

    it('are both under way, and one that ends leaves the other so', () => {
      expect(inState(askState(both), 'active')).toEqual(
        ['app-gateway', 'gateway', 'gateway-toolDdb', 'gateway-toolNfm', 'step:tool', 'toolDdb', 'toolNfm']);
      const v = askState([...both, ended(30, DDB_TOOL, 1, false)]);
      expect(inState(v, 'active')).toEqual(['app-gateway', 'gateway', 'gateway-toolNfm', 'step:tool', 'toolNfm']);
      expect(v.nodes.toolDdb).toEqual({ state: 'failed', value: text('system.v.ms', { ms: 20 }) });
      expect(v.steps.tool.value).toEqual(text('system.v.tool', { name: 'list_monitors' }));
      expect(tools(v)).toEqual([[null, null], [false, 20]]);
    });

    it('show a failure of one tool that was called twice, whichever call ends last, until it is called again', () => {
      const twice = [...calls(), begun(10, NFM_TOOL, 0), begun(11, NFM_TOOL, 1)];
      const states = (events: AskEvent[]) => { const v = askState(events); return [v.nodes.toolNfm.state, v.edges['gateway-toolNfm'], v.steps.tool.state]; };
      const failed = [...twice, ended(30, NFM_TOOL, 0, false), ended(50, NFM_TOOL, 1)];
      expect(states(failed)).toEqual(['failed', 'failed', 'failed']);
      expect(states([...twice, ended(30, NFM_TOOL, 1), ended(50, NFM_TOOL, 0, false)])).toEqual(['failed', 'failed', 'failed']);
      // A call whose input is no JSON ends before the next one of its turn begins.
      expect(states([...calls(), begun(10, NFM_TOOL, 0), ended(10, NFM_TOOL, 0, false), begun(11, NFM_TOOL, 1), ended(50, NFM_TOOL, 1)])).toEqual(['failed', 'failed', 'failed']);
      expect(states([...failed, status(51, 'analyzing'), begun(60, NFM_TOOL, 2), ended(70, NFM_TOOL, 2)])).toEqual(['ok', 'ok', 'ok']);
    });

    it('a call that was not delivered says nothing about the tool, which the other call reached', () => {
      const v = askState([...calls(), begun(10, NFM_TOOL, 0), begun(11, NFM_TOOL, 1),
        { ...lost(30, NFM_TOOL), call: 0 } as AskEvent, ended(50, NFM_TOOL, 1)]);
      expect(v.nodes.toolNfm.state).toBe('ok');
      expect(v.steps.tool).toMatchObject({ state: 'failed', note: text('system.note.notDelivered') });
    });

    it('have their own result and time in the end, also when it is the same tool twice', () => {
      const v = askState([...both, ended(30, DDB_TOOL, 1, false), ended(50, NFM_TOOL, 0), status(51, 'analyzing')]);
      expect(tools(v)).toEqual([[true, 40], [false, 20]]);
      expect([v.nodes.toolNfm.state, v.nodes.toolDdb.state, v.nodes.gateway.state, v.steps.tool.state]).toEqual(['ok', 'failed', 'ok', 'failed']);
      const twice = [...calls(), begun(10, NFM_TOOL, 0), begun(11, NFM_TOOL, 1), ended(30, NFM_TOOL, 1)];
      expect(tools(askState(twice))).toEqual([[null, null], [true, 20]]);
      expect(askState(twice).nodes.toolNfm.state).toBe('active');
      expect(askState([...twice, ended(50, NFM_TOOL, 0)]).nodes.toolNfm.state).toBe('ok');
    });

    it('all fail with an error of the answer, and none has a result when it is stopped', () => {
      expect(tools(askState([...both, { type: 'error', reason: 'server', at: 20 }]))).toEqual([[false, null], [false, null]]);
      expect(tools(askState([...both, stopped(20)]))).toEqual([[null, null], [null, null]]);
    });
  });

  it('the gateway keeps the time of the tool list through the tool calls', () => {
    const value = text('system.v.ms', { ms: 400 });
    const events = calls([NFM_TOOL, true]);
    for (let n = 3; n <= events.length; n++) {
      expect(askState(events.slice(0, n)).nodes.gateway.value, `after ${n}`).toEqual(value);
    }
  });

  const reused: AskEvent = { type: 'tools_ready', count: 27, ms: 0, cached: true, at: 2 };

  it('a list that was not read has no time in the log either', () => {
    const { log } = askState([{ type: 'sent', at: 0 }, { type: 'status', stage: 'connecting', at: 1 }, reused]);
    expect(log[1]).toEqual({ at: 1, text: text('system.v.toolList'), ok: true, ms: null });
  });

  it('a tool list from the cache shows that on the gateway, and no time', () => {
    const v = askState([sent, status(1, 'connecting'), reused]);
    expect(v.nodes.gateway).toEqual({ state: 'ok', value: text('system.v.cacheUsed') });
    expect(v.steps.prepare.value).toEqual(text('system.v.toolCount', { n: 27 }));
  });

  it('a call that the gateway did not deliver fails the gateway; nothing is known about the tool', () => {
    const events = [sent, status(1, 'connecting'), reused, status(3, `tool:${NFM_TOOL}`), lost(123, NFM_TOOL)];
    const v = askState(events);
    expect(inState(v, 'failed')).toEqual(['app-gateway', 'gateway', 'step:tool']);
    expect(v.nodes.gateway).toEqual({ state: 'failed', value: null });
    expect(v.nodes.toolNfm).toEqual({ state: 'unknown', value: null });
    expect(v.edges['gateway-toolNfm']).toBe('unknown');
    expect(v.steps.tool).toEqual(
      { state: 'failed', value: text('system.v.ms', { ms: 120 }), note: text('system.note.notDelivered') });
    expect(v.log.at(-1)).toEqual({ at: 3, text: text('system.v.tool', { name: 'list_monitors' }), ok: false, ms: 120 });
    // The answer goes on and hides neither.
    const over = askState([...events, status(124, 'analyzing'), chunk(900), finished(1000)]);
    expect(inState(over, 'failed')).toEqual(['app-gateway', 'gateway', 'step:tool']);
    expect(over.nodes.toolNfm).toEqual({ state: 'unknown', value: null });
  });

  it('the next call that the gateway delivers shows that it works again, also one of another tool', () => {
    const start = [...calls(), status(5, `tool:${NFM_TOOL}`), lost(9, NFM_TOOL)];
    const retried = askState([...start, status(9, 'analyzing'), status(10, `tool:${NFM_TOOL}`), end(20, NFM_TOOL, true, 8)]);
    expect(inState(retried, 'failed')).toEqual([]);
    expect(retried.nodes.gateway).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 400 }) });
    expect(retried.nodes.toolNfm).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 8 }) });
    expect(retried.steps.tool.note).toBeNull();

    const other = askState([...start, status(10, `tool:${DDB_TOOL}`), end(20, DDB_TOOL, true, 8)]);
    expect(other.nodes.gateway).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 400 }) });
    expect(other.nodes.toolNfm.state).toBe('unknown');
    expect(other.nodes.toolDdb.state).toBe('ok');
    // The lost call is not forgotten.
    expect(inState(other, 'failed')).toEqual(['step:tool']);
    expect(other.steps.tool.note).toEqual(text('system.note.notDelivered'));
  });

  it('a tool Lambda is judged by the calls that reached it', () => {
    const lostFirst = askState([...calls(), status(5, `tool:${NFM_TOOL}`), lost(9, NFM_TOOL),
      status(10, `tool:${OTHER_NFM_TOOL}`), end(20, OTHER_NFM_TOOL, true, 8)]);
    expect(lostFirst.nodes.toolNfm).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 8 }) });
    expect(lostFirst.edges['gateway-toolNfm']).toBe('ok');

    const lostAfter = askState([...calls([NFM_TOOL, true]), status(30, `tool:${NFM_TOOL}`), lost(40, NFM_TOOL)]);
    expect(lostAfter.nodes.toolNfm).toEqual({ state: 'ok', value: null });
    expect(inState(lostAfter, 'failed')).toEqual(['app-gateway', 'gateway', 'step:tool']);
  });

  it('a tool that reported an error stays failed when a later call of its target is not delivered', () => {
    const v = askState([...calls([NFM_TOOL, false]), status(30, `tool:${OTHER_NFM_TOOL}`), lost(40, OTHER_NFM_TOOL)]);
    // Its value was that of the call before.
    expect(v.nodes.toolNfm).toEqual({ state: 'failed', value: null });
    expect(v.nodes.gateway.state).toBe('failed');
  });

  it.each([
    ['while it arrives', []],
    ['after a tool that followed it', [status(3000, `tool:${NFM_TOOL}`), end(3500, NFM_TOOL, true, 500),
      status(3501, 'analyzing')]],
  ])('an error %s marks the answer as cut off', (_, between) => {
    const v = askState([sent, status(1, 'connecting'), ready(2), chunk(2100), ...between, broken(4000)]);
    expect(v.steps.answer).toEqual({ state: 'failed', value: text('system.v.firstChunk', { s: 2.1 }), note: null });
    expect(v.log.find((r) => r.text.key === 'system.step.ask.answer')!.ok).toBe(false);
  });

  describe('the Decider and the figures', () => {
    const decision = (at: number, part: Partial<Decision>): AskEvent => ({ type: 'decision', at,
      decision: { by: 'decider', state: 'answered', kind: 'reliability', confidence: 0.91, deep: false, resources: false,
        ms: 240, ...part } });
    const figures = (at: number, part: Partial<Extract<AskEvent, { type: 'figures' }>> = {}): AskEvent =>
      ({ type: 'figures', at, state: 'shown', sources: ['dynamodb'], ms: 900, ...part });
    const asked = [sent, status(20, 'deciding')];
    const short = [...asked, decision(270, {}), status(271, 'figures'), figures(1180), status(1181, 'analyzing'),
      chunk(2600), finished(4000)];

    it('follows a question that is answered from the figures, state by state', () => {
      const active = [
        [...PATH, 'step:send'].sort(),
        ['app', 'app-decider', 'decider', 'step:decide'],
        [],
        ['app', 'app-cloudwatch', 'app-dynamodb', 'cloudwatch', 'dynamodb', 'step:figures'],
        [],
        THINKING,
        ANSWERING,
        [],
      ];
      active.forEach((ids, i) =>
        expect(inState(askState(short.slice(0, i + 1)), 'active'), `after ${short[i].type} ${i}`).toEqual(ids));

      const v = askState(short);
      expect(v.nodes.decider).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 240 }) });
      expect(v.edges['app-decider']).toBe('ok');
      expect(v.steps.decide).toEqual({ state: 'ok', value: text('system.v.kind.reliability'), note: null });
      expect(v.steps.figures).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 900 }), note: null });
      // Only what the figures were read from.
      expect(v.nodes.dynamodb.state).toBe('ok');
      expect(v.edges['app-dynamodb']).toBe('ok');
      expect(v.nodes.cloudwatch).toEqual({ state: 'unused', value: null });
      expect(v.edges['app-cloudwatch']).toBe('unused');
      // No tools were needed.
      expect([v.steps.prepare.state, v.steps.tool.state, v.nodes.gateway.state]).toEqual(['unused', 'unused', 'unused']);
      expect(v.log.map((r) => [r.at, r.text.key, r.ok, r.ms])).toEqual([
        [0, 'system.step.ask.send', true, null],
        [20, 'system.step.ask.decide', true, 240],
        [271, 'system.step.ask.figures', true, 900],
        [1181, 'system.step.ask.think', true, null],
        [2600, 'system.step.ask.answer', true, null],
      ]);
    });

    it('a Decider that is not configured is unused and says so', () => {
      const events = [sent, decision(2, { state: 'not_configured', kind: null, confidence: null, ms: null })];
      const v = askState(events);
      const value = text('system.v.notConfigured');
      expect(v.nodes.decider).toEqual({ state: 'unused', value });
      expect(v.edges['app-decider']).toBe('unused');
      expect(v.steps.decide).toEqual({ state: 'unused', value, note: text('system.note.noDecider') });
      // It is not something that happened, and the question is still on its way.
      expect(v.log.map((r) => r.text.key)).toEqual(['system.step.ask.send']);
      const done = askState([...events, status(3, 'connecting'), ready(9), chunk(20), finished(30)]);
      expect(done.steps.decide.state).toBe('unused');
      expect(done.steps.figures).toEqual({ state: 'unused', value: null, note: null });
    });

    it.each([['timeout', 'system.v.decideTimeout', 1000], ['error', 'system.v.decideError', 12],
      ['paused', 'system.v.decidePaused', null]] as const)('a Decider that did not answer (%s) stays failed', (state, key, ms) => {
      const v = askState([...asked, decision(1020, { state, kind: null, confidence: null, ms }),
        status(1021, 'connecting'), ready(1300), chunk(4000), finished(6000)]);
      expect(inState(v, 'failed')).toEqual(['app-decider', 'decider', 'step:decide']);
      expect(v.nodes.decider.value).toEqual(text(key));
      expect(v.steps.decide).toEqual({ state: 'failed', value: text(key), note: text('system.note.noDecider') });
      expect(v.log[1]).toEqual({ at: 20, text: text('system.step.ask.decide'), ok: false, ms });
      expect(v.steps.answer.state).toBe('ok');
    });

    it('an unsure answer is an answer, and the question goes the way without figures', () => {
      const v = askState([...asked, decision(300, { state: 'unsure', kind: null, confidence: 0.41, ms: 280 })]);
      expect(v.nodes.decider).toEqual({ state: 'ok', value: text('system.v.ms', { ms: 280 }) });
      expect(v.steps.decide).toEqual({ state: 'ok', value: text('system.v.unsure'), note: text('system.note.unsure') });
      expect(v.log[1]).toEqual({ at: 20, text: text('system.step.ask.decide'), ok: true, ms: 280 });
    });

    it.each([['not_configured', null], ['unsure', null], ['timeout', null], ['answered', 'none']] as const)(
      'without a kind (%s, %s) the figures are passed over, which a question stopped later does not hide', (state, kind) => {
        const v = askState([sent, status(1, 'deciding'), decision(20, { state, kind }), status(21, 'connecting'), stopped(30)]);
        expect(v.steps.figures).toEqual({ state: 'unused', value: null, note: null });
        expect([v.nodes.dynamodb.state, v.nodes.cloudwatch.state, v.edges['app-dynamodb']]).toEqual(['unused', 'unused', 'unused']);
        expect(v.steps.tool.state).toBe('unknown');
      });

    it('a kind that a button knew is no answer of the Decider', () => {
      const v = askState([sent, decision(2, { by: 'rule', ms: null, confidence: null })]);
      expect(v.nodes.decider).toEqual({ state: 'unused', value: null });
      expect(v.steps.decide).toEqual({ state: 'unused', value: text('system.v.kind.reliability'), note: null });
    });

    it.each([['timeout', 'failed', null], ['error', 'failed', null],
      ['none', 'ok', text('system.note.noFigures')]] as const)('figures that ended with %s do not say what was read', (state, step, note) => {
      const v = askState([...asked, decision(270, {}), status(271, 'figures'), figures(1180, { state, sources: [] }),
        status(1190, 'connecting')]);
      expect(v.steps.figures).toEqual({ state: step, value: text('system.v.ms', { ms: 900 }), note });
      expect(v.log[2].ok).toBe(step === 'ok');
      for (const id of ['dynamodb', 'cloudwatch'] as const) {
        expect(v.nodes[id], id).toEqual({ state: 'unknown', value: null });
        expect(v.edges[`app-${id}`]).toBe('unknown');
      }
    });

    it('a question stopped while it waits for the Decider leaves its result open', () => {
      const v = askState([...asked, stopped(200)]);
      expect(v.steps.decide).toEqual({ state: 'unknown', value: null, note: text('system.v.stopped') });
      expect(v.nodes.decider.state).toBe('unknown');
    });

    it.each(ANALYSIS_KINDS)('the kind %s has a text', (kind) => {
      for (const dict of [ko, en] as Record<string, string>[]) expect(dict[`system.v.kind.${kind}`]).toBeTruthy();
    });
  });

  it('every text is translated and gets all its placeholders', () => {
    const views = [...recorded.map((_, i) => after(i + 1)), askState([sent, status(1, 'connecting'), status(2, 'fallback')]),
      askState([sent, stopped(9)]), askState([...calls(), status(5, `tool:${NFM_TOOL}`), lost(9, NFM_TOOL)])];
    for (const lang of ['ko', 'en'] as const) {
      for (const t of views.flatMap((v) => [...texts(v), ...v.log.map((r) => r.text)])) {
        const filled = translate(lang, t.key, t.vars);
        expect(filled, t.key).not.toBe(t.key);
        expect(filled, t.key).not.toContain('{');
      }
    }
  });
});
