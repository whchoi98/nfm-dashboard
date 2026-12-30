import { describe, expect, it } from 'vitest';
import en from '../i18n/translations/en.json';
import ko from '../i18n/translations/ko.json';
import { EDGES, FLOWS, NODE_IDS, type EdgeId, type NodeId } from './map';
import { collectState, type MapView, type SegmentText, type SystemPayload } from './state';

const stats = { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 332 };
const archive = { errors: 0, iteratorAgeMs: 2400, incomingRecords: 332, freshnessSeconds: 330 };

const payload = (over: {
  age?: number | null; stats?: Partial<typeof stats>; archive?: Partial<SystemPayload['archive']>;
} = {}): SystemPayload => {
  const age = over.age === undefined ? 180 : over.age;
  return {
    checkedAt: '2026-12-30T12:00:00.000Z',
    collect: age === null
      ? { cycleTs: null, ageSeconds: null, stats: null }
      : { cycleTs: '2026-12-30T11:57:00.000Z', ageSeconds: age, stats: { ...stats, ...over.stats } },
    history: [],
    archive: { ...archive, ...over.archive },
  };
};
const view = (over?: Parameters<typeof payload>[0]) => collectState(payload(over), false);

const COLLECT_NODES: NodeId[] = ['scheduler', 'collector', 'nfmAgent', 'nfm', 'dnsLogs', 'dynamodb',
  'transform', 'firehose', 's3'];
const COLLECT_EDGES: EdgeId[] = ['scheduler-collector', 'nfmAgent-nfm', 'nfm-collector', 'dnsLogs-collector',
  'collector-dynamodb', 'dynamodb-transform', 'transform-firehose', 'firehose-s3'];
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

  it('every text is translated and gets all its placeholders', () => {
    const views = [view({ age: 901, stats: { throttled: 1 } }), view({ stats: { failed: 1, succeeded: 59 } }),
      view({ archive: { errors: 1 } }), view({ archive: { incomingRecords: 0 } })];
    for (const dict of [ko, en] as Record<string, string>[]) {
      for (const t of views.flatMap(texts)) {
        const filled = dict[t.key]?.replace(/\{(\w+)\}/g, (m, name) => String(t.vars?.[name] ?? m));
        expect(filled, t.key).toBeTruthy();
        expect(filled, t.key).not.toContain('{');
      }
    }
  });
});
