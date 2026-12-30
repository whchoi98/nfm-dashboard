// Turns what the server reported into the colour and text of each part of the system map.
// Pure, and runs in the browser: only types from the server modules.
import type { ArchiveMetrics } from '../archive-metrics';
import { STALE_SECONDS } from '../collection-status';
import type { CycleStats } from '../types';
import { EDGES, FLOWS, NODE_IDS, type EdgeId, type FlowId, type NodeId } from './map';

export type SegmentState = 'ok' | 'active' | 'delayed' | 'failed' | 'unknown' | 'unused' | 'idle';
export interface SegmentText { key: string; vars?: Record<string, string | number> }
export interface SegmentView { state: SegmentState; value: SegmentText | null }
export interface StepView extends SegmentView { note: SegmentText | null }
export interface MapView {
  nodes: Record<NodeId, SegmentView>; edges: Record<EdgeId, SegmentState>; steps: Record<string, StepView>;
}
export interface SystemPayload {
  checkedAt: string;
  collect: { cycleTs: string | null; ageSeconds: number | null; stats: CycleStats | null };
  history: { cycleTs: string; stats: CycleStats }[]; // up to 24, oldest first
  archive: ArchiveMetrics;
}

const text = (key: string, vars?: SegmentText['vars']): SegmentText => (vars ? { key, vars } : { key });

/** Every part of the flow in the `initial` state and without a value; everything else is unused. */
function blankView(flow: FlowId, initial: SegmentState): MapView {
  const { steps } = FLOWS[flow];
  const nodes = new Set(steps.flatMap((s) => s.nodes));
  const edges = new Set(steps.flatMap((s) => s.edges));
  return {
    nodes: Object.fromEntries(NODE_IDS.map((id) =>
      [id, { state: nodes.has(id) ? initial : 'unused', value: null }])) as MapView['nodes'],
    edges: Object.fromEntries(EDGES.map((e) =>
      [e.id, edges.has(e.id) ? initial : 'unused'])) as MapView['edges'],
    steps: Object.fromEntries(steps.map((s) => [s.id, { state: initial, value: null, note: null }])),
  };
}

// Where one part has several readings, the first of these that any of them shows wins.
const PRECEDENCE: SegmentState[] = ['failed', 'delayed', 'unknown', 'ok'];
const worstOf = (parts: SegmentView[]): SegmentView =>
  parts.reduce((worst, p) => (PRECEDENCE.indexOf(p.state) < PRECEDENCE.indexOf(worst.state) ? p : worst));

function applyCycle(view: MapView, { ageSeconds, stats }: SystemPayload['collect']): void {
  // Without a record nothing is known: it is not late.
  if (ageSeconds === null || stats === null) return;

  const late = ageSeconds > STALE_SECONDS;
  const start: SegmentState = late ? 'delayed' : 'ok';
  const since = text('system.v.sinceCollect', { min: Math.floor(ageSeconds / 60) });
  view.steps.start = { state: start, value: since, note: late ? text('system.note.stopped') : null };
  view.nodes.scheduler = { state: start, value: null };
  view.nodes.collector = { state: start, value: since };
  view.edges['scheduler-collector'] = start;

  const { started, succeeded, failed, throttled, rows } = stats;
  const counts = text('system.v.queries', { ok: succeeded, total: started, rows });
  const query: SegmentState = succeeded === 0 ? 'failed' : failed > 0 ? 'delayed' : 'ok';
  const stored = text('system.v.stored');
  const lastCycle = late ? text('system.note.lastCycle') : null;
  const retries = throttled > 0 ? text('system.v.retries', { n: throttled }) : null;
  view.steps.query = {
    state: late ? 'unknown' : query,
    value: query === 'delayed' ? text('system.v.partialFail', { n: failed }) : counts,
    note: lastCycle ?? retries,
  };
  view.steps.store = { state: late ? 'unknown' : 'ok', value: stored, note: lastCycle };
  if (late) return; // the drawing has no room for the note, so its nodes drop the old values

  view.nodes.nfm = { state: query, value: counts };
  view.edges['nfm-collector'] = query;
  view.nodes.dynamodb = { state: 'ok', value: stored };
  view.edges['collector-dynamodb'] = 'ok';
}

function applyArchive(view: MapView, archive: ArchiveMetrics): void {
  const { errors, iteratorAgeMs, incomingRecords, freshnessSeconds } = archive;
  const age = iteratorAgeMs === null ? null
    : text('system.v.iteratorAge', { s: Math.round(iteratorAgeMs / 1000) });

  const transform: SegmentView = errors !== null && errors > 0
    ? { state: 'failed', value: text('system.v.errors', { n: errors }) }
    : iteratorAgeMs !== null && iteratorAgeMs > STALE_SECONDS * 1000
      ? { state: 'delayed', value: age }
      : { state: errors === null || iteratorAgeMs === null ? 'unknown' : 'ok', value: age };
  const firehose: SegmentView = incomingRecords === null ? { state: 'unknown', value: null }
    : { state: incomingRecords === 0 ? 'delayed' : 'ok',
      value: text('system.v.received', { n: incomingRecords }) };
  const s3: SegmentView = freshnessSeconds === null ? { state: 'unknown', value: null }
    : { state: freshnessSeconds > STALE_SECONDS ? 'delayed' : 'ok',
      value: text('system.v.freshness', { s: Math.round(freshnessSeconds) }) };

  view.nodes.transform = transform;
  view.nodes.firehose = firehose;
  view.nodes.s3 = s3;
  view.edges['dynamodb-transform'] = transform.state;
  view.edges['transform-firehose'] = firehose.state;
  view.edges['firehose-s3'] = s3.state;

  // S3 first: with everything in order the step shows how old the oldest waiting data is.
  const worst = worstOf([s3, transform, firehose]);
  view.steps.archive = { state: worst.state, value: worst.state === 'unknown' ? null : worst.value, note: null };
}

/**
 * The collection flow. `failed`: the last request failed, so an earlier payload says nothing about now.
 * The NFM agent and the DNS logs stay unknown: nothing about them is recorded.
 */
export function collectState(payload: SystemPayload | null, failed: boolean): MapView {
  const view = blankView('collect', 'unknown');
  if (failed || payload === null) return view;
  applyCycle(view, payload.collect);
  applyArchive(view, payload.archive);
  return view;
}
