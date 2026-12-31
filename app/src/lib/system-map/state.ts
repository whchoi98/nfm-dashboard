// Turns what the server reported into the colour and text of each part of the system map.
// Pure, and runs in the browser: only types from the server modules.
import type { ArchiveMetrics } from '../archive-metrics';
import type { DeciderState, Decision, Figures, FiguresState } from '../chat/types';
import { STALE_SECONDS } from '../collection-status';
import type { JudgeStatus } from '../incidents/types';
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
  judge: JudgeStatus | null; // null when its table could not be read
}
export interface TracePayload {
  serverMs: number; // from the start of the reads to the end of the last one
  record: { ok: boolean; ms: number }; // the collection record, which is read every time
  flows: { ok: boolean; ms: number; cached: boolean };
  cloudwatch: { ok: boolean; ms: number; cached: boolean };
}
export type TraceInput = { status: 'idle' | 'running' }
  | { status: 'failed'; reason?: 'auth' | 'timeout' } // where it is known
  | { status: 'done'; totalMs: number; pop: string | null; server: TracePayload };

/** What the page heard about one question; `at` is milliseconds since it was sent. */
export type AskEvent = { at: number } & (
  | { type: 'sent' } | { type: 'status'; stage: string; call?: number } | { type: 'decision'; decision: Decision }
  | { type: 'figures'; state: FiguresState; sources: Figures['sources']; ms: number }
  | { type: 'tools_ready'; count: number; ms: number; cached: boolean }
  | { type: 'tool_end'; name: string; call?: number; ok: boolean; delivered: boolean; ms: number } | { type: 'chunk' }
  | { type: 'done'; model: string; usedTools: string[] }
  | { type: 'error'; reason: 'auth' | 'cut' | 'server' } | { type: 'stopped' });
/** One part of the answer, in the order they began; `ok` is null while it is under way, and if the question was stopped then. */
export interface AskLogRow { at: number; text: SegmentText; ok: boolean | null; ms: number | null }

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
const worstOf = <T extends { state: SegmentState }>(parts: T[]): T =>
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

const MINUTE = 60_000;
/** A message goes out with the judgement, so it waits only when SNS refused it. */
const MESSAGE_LATE_MS = 10 * MINUTE;

function sentText(lastMessageAt: string | null, now: number): SegmentText {
  if (lastMessageAt === null) return text('system.v.neverSent');
  const minutes = Math.max(0, Math.floor((now - Date.parse(lastMessageAt)) / MINUTE));
  if (minutes < 60) return text('system.v.sentMinutes', { n: minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? text('system.v.sentHours', { n: hours }) : text('system.v.sentDays', { n: Math.floor(hours / 24) });
}

function applyJudge(view: MapView, { checkedAt, collect, judge }: SystemPayload): void {
  // A server of the version before does not send it: undefined.
  if (!judge?.cycleTs || collect.cycleTs === null || collect.ageSeconds === null) return;
  const now = Date.parse(checkedAt);
  const behind = Date.parse(collect.cycleTs) - Date.parse(judge.cycleTs) > STALE_SECONDS * 1000;
  // Without a new collection there is nothing to judge, and nothing shows that the judge still runs.
  const state: SegmentState = behind ? 'delayed' : collect.ageSeconds > STALE_SECONDS ? 'unknown' : 'ok';
  const since = text('system.v.sinceCollect', { min: Math.floor((now - Date.parse(judge.cycleTs)) / MINUTE) });
  view.steps.judge = { state, value: since,
    note: behind ? text('system.note.judgeBehind') : state === 'unknown' ? text('system.note.lastCycle') : null };
  view.nodes.judge = { state, value: state === 'unknown' ? null : since };
  view.edges['scheduler-judge'] = state;
  view.edges['dynamodb-judge'] = state;

  const waited = judge.waitingSince === null ? null : now - Date.parse(judge.waitingSince);
  const notify: StepView = !judge.sending ? { state: 'unused', value: text('system.v.sendingOff'), note: null }
    : waited !== null && waited > MESSAGE_LATE_MS
      ? { state: 'delayed', value: text('system.v.messageWaits', { min: Math.floor(waited / MINUTE) }), note: null }
      : { state: state === 'ok' ? 'ok' : 'unknown',
        value: waited === null ? sentText(judge.lastMessageAt, now) : text('system.v.messageWaits', { min: Math.floor(waited / MINUTE) }),
        note: state === 'ok' ? null : text('system.note.lastJudged') };
  view.steps.notify = notify;
  view.nodes.sns = { state: notify.state, value: notify.state === 'unknown' ? null : notify.value };
  view.edges['judge-sns'] = notify.state;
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
  applyJudge(view, payload);
  return view;
}

/** One state for the request path from the browser to the app, which the first step stands for. */
function markRequestPath(view: MapView, state: SegmentState): void {
  const { id, nodes, edges } = FLOWS.trace.steps[0];
  view.steps[id] = { state, value: null, note: null };
  for (const n of nodes) view.nodes[n] = { state, value: null };
  for (const e of edges) view.edges[e] = state;
}

/** The page load flow: one request, from before it is sent to its measured times. */
export function traceState(input: TraceInput): MapView {
  if (input.status !== 'done') {
    const view = blankView('trace', input.status === 'failed' ? 'unknown' : 'idle');
    if (input.status !== 'idle') markRequestPath(view, input.status === 'running' ? 'active' : 'failed');
    return view;
  }

  const { totalMs, pop, server: { serverMs, record, flows, cloudwatch } } = input;
  const ms = (n: number) => text('system.v.ms', { ms: Math.round(n) });
  const total = ms(totalMs);
  const location = pop === null ? null : text('system.v.pop', { pop });
  // CloudFront and the ALB cannot be timed apart: everything but the reads of the server is one value.
  const network = text('system.v.network', { ms: Math.max(0, Math.round(totalMs - serverMs)) });
  const source = (ok: boolean, value: SegmentText): SegmentView =>
    (ok ? { state: 'ok', value } : { state: 'failed', value: null });
  // The two reads run side by side. That of reused flows is only the check for a new collection.
  const dbMs = Math.max(record.ms, flows.ms);
  const db = source(record.ok && flows.ok, ms(dbMs));
  const metrics = source(cloudwatch.ok, cloudwatch.cached ? text('system.v.cacheUsed') : ms(cloudwatch.ms));
  const failed = db.state === 'failed' || metrics.state === 'failed';
  const reused = flows.cached && cloudwatch.cached ? 'bothCached'
    : flows.cached ? 'flowsCached' : cloudwatch.cached ? 'metricsCached' : null;

  const view = blankView('trace', 'ok');
  view.steps.connect = { state: 'ok', value: network, note: location };
  view.steps.cache = { state: 'ok', value: text(flows.cached ? 'system.v.cacheHit' : 'system.v.cacheMiss'),
    note: text('system.note.onePod') };
  // The sources are read side by side as well. A reused CloudWatch answer was not read.
  view.steps.read = failed ? { state: 'failed', value: null, note: null }
    : { state: 'ok', value: ms(cloudwatch.cached ? dbMs : Math.max(dbMs, cloudwatch.ms)),
      note: reused && text(`system.note.${reused}`) };
  view.steps.respond = { state: 'ok', value: total, note: null };

  view.nodes.browser = { state: 'ok', value: total };
  view.nodes.cloudfront = { state: 'ok', value: location };
  view.nodes.alb = { state: 'ok', value: network };
  view.nodes.app = { state: 'ok', value: text('system.v.server', { ms: serverMs }) };
  view.nodes.dynamodb = db;
  view.nodes.cloudwatch = metrics;
  view.edges['app-dynamodb'] = db.state;
  view.edges['app-cloudwatch'] = metrics.state;
  return view;
}

// The gateway names a tool `<target>___<tool>`; the targets are set in tools/create_gateway.py.
const TOOL_NODES: Record<string, 'toolNetwork' | 'toolNfm' | 'toolDdb'> = {
  'network-mcp-target': 'toolNetwork', 'nfm-mcp-target': 'toolNfm', 'ddb-mcp-target': 'toolDdb',
};

export const toolName = (full: string) => {
  const [first, ...rest] = full.split('___');
  return rest.length ? { node: TOOL_NODES[first], name: rest.join('___') } : { node: undefined, name: first };
};

/** Milliseconds as seconds with at most one decimal. */
export const seconds = (ms: number) => Math.round(ms / 100) / 10;

/** Why the Decider gave no answer although it is configured. */
const NO_DECISION: Partial<Record<DeciderState, string>> = {
  timeout: 'system.v.decideTimeout', error: 'system.v.decideError', paused: 'system.v.decidePaused',
};

/** The AI question flow: the events of one question, replayed into what is under way now. */
export function askState(events: AskEvent[]): MapView & { log: AskLogRow[] } {
  const view = blankView('ask', 'idle');
  const log: AskLogRow[] = [];
  let open = null as AskLogRow | null; // the row of what is under way
  // The tool calls under way, by their number: the tools of one turn run at the same time.
  const running = new Map<number | string, { row: AskLogRow; node: NodeId | undefined }>();
  let firstText: SegmentText | null = null;
  let toolList: SegmentText | null = null; // what the gateway shows of it
  // The latest result of each tool, by its full name: of all calls, and of those that reached the tool.
  const results = new Map<string, Extract<AskEvent, { type: 'tool_end' }> & { turn: number }>();
  const delivered = new Map(results);
  let turn = 0; // of the model, which learns only after a turn that a call failed

  /** Replaces one state on every node, edge and step. */
  const replace = (from: SegmentState, to: SegmentState) => {
    for (const part of [...Object.values(view.nodes), ...Object.values(view.steps)]) {
      if (part.state === from) part.state = to;
    }
    for (const { id } of EDGES) if (view.edges[id] === from) view.edges[id] = to;
  };
  const close = (ok: boolean) => {
    if (open) open.ok = ok;
    open = null;
    for (const { row } of running.values()) row.ok = ok;
    running.clear();
  };
  const light = ({ nodes, edges }: { nodes: NodeId[]; edges: EdgeId[] }) => {
    for (const id of nodes) view.nodes[id] = { state: 'active', value: view.nodes[id].value };
    for (const id of edges) view.edges[id] = 'active';
  };
  const addRow = (at: number, label: SegmentText) => {
    const row: AskLogRow = { at, text: label, ok: null, ms: null };
    log.push(row);
    return row;
  };
  /** Ends what was under way and starts the next part, by default with all of its step. */
  const begin = (at: number, stepId: string, label: SegmentText,
    part?: { nodes: NodeId[]; edges: EdgeId[] }) => {
    close(true);
    replace('active', 'ok');
    light(part ?? FLOWS.ask.steps.find((s) => s.id === stepId)!);
    view.steps[stepId] = { state: 'active', value: null, note: null };
    open = addRow(at, label);
  };
  const think = (at: number) => {
    if (view.steps.think.state !== 'active') begin(at, 'think', text('system.step.ask.think'));
  };

  for (const e of events) {
    if (e.type === 'sent') {
      begin(e.at, 'send', text('system.step.ask.send'));
    } else if (e.type === 'status' && e.stage === 'deciding') {
      begin(e.at, 'decide', text('system.step.ask.decide'));
    } else if (e.type === 'decision') {
      const { by, state, kind, ms } = e.decision;
      const kindText = kind && text(`system.v.kind.${kind}`);
      const failure = NO_DECISION[state];
      if (!kind || kind === 'none') {
        // The figures are passed over, whatever becomes of the question.
        const { nodes, edges } = FLOWS.ask.steps.find((s) => s.id === 'figures')!;
        for (const id of nodes) if (id !== 'app') view.nodes[id] = { state: 'unused', value: null };
        for (const id of edges) view.edges[id] = 'unused';
        view.steps.figures = { state: 'unused', value: null, note: null };
      }
      if (by === 'rule' || state === 'not_configured') {
        // Nobody was asked: nothing began, and what is under way goes on.
        const value = by === 'rule' ? null : text('system.v.notConfigured');
        view.nodes.decider = { state: 'unused', value };
        view.edges['app-decider'] = 'unused';
        view.steps.decide = { state: 'unused', value: value ?? kindText, note: value && text('system.note.noDecider') };
        continue;
      }
      const result = failure ? text(failure) : kindText ?? text('system.v.unsure');
      if (open) open.ms = ms;
      close(!failure);
      replace('active', 'ok');
      const end = failure ? 'failed' : 'ok';
      view.nodes.decider = { state: end, value: failure || ms === null ? result : text('system.v.ms', { ms }) };
      view.edges['app-decider'] = end;
      view.steps.decide = { state: end, value: result,
        note: failure ? text('system.note.noDecider') : kindText ? null : text('system.note.unsure') };
    } else if (e.type === 'status' && e.stage === 'figures') {
      begin(e.at, 'figures', text('system.step.ask.figures'));
    } else if (e.type === 'figures') {
      const failed = e.state === 'timeout' || e.state === 'error';
      if (open) open.ms = e.ms;
      close(!failed);
      replace('active', 'ok');
      // Without figures nobody knows what was read of them.
      for (const id of ['dynamodb', 'cloudwatch'] as const) {
        const state = e.state !== 'shown' ? 'unknown' : e.sources.includes(id) ? 'ok' : 'unused';
        view.nodes[id] = { state, value: null };
        view.edges[`app-${id}`] = state;
      }
      view.steps.figures = { state: failed ? 'failed' : 'ok', value: text('system.v.ms', { ms: e.ms }),
        note: e.state === 'none' ? text('system.note.noFigures') : null };
    } else if (e.type === 'status' && e.stage === 'connecting') {
      const value = text('system.v.toolList');
      begin(e.at, 'prepare', value);
      view.steps.prepare.value = value;
      view.nodes.gateway.value = value;
    } else if (e.type === 'tools_ready') {
      if (open && !e.cached) open.ms = e.ms;
      think(e.at);
      toolList = e.cached ? text('system.v.cacheUsed') : text('system.v.ms', { ms: e.ms });
      view.steps.prepare.value = text('system.v.toolCount', { n: e.count });
      view.nodes.gateway.value = toolList;
    } else if (e.type === 'status' && e.stage === 'fallback') {
      const value = text('system.v.noTools');
      if (open) open.text = value;
      close(false);
      view.nodes.gateway = { state: 'failed', value };
      view.edges['app-gateway'] = 'failed';
      view.steps.prepare = { state: 'failed', value, note: null };
      think(e.at);
    } else if (e.type === 'status' && e.stage === 'analyzing') {
      turn += 1;
      think(e.at);
    } else if (e.type === 'status' && e.stage.startsWith('tool:')) {
      const full = e.stage.slice('tool:'.length);
      const { node, name } = toolName(full);
      const value = text('system.v.tool', { name });
      const part: { nodes: NodeId[]; edges: EdgeId[] } = node
        ? { nodes: ['gateway', node], edges: ['app-gateway', `gateway-${node}`] }
        : { nodes: ['gateway'], edges: ['app-gateway'] };
      if (running.size === 0) begin(e.at, 'tool', value, part);
      else light(part);
      running.set(e.call ?? full, { row: open ?? addRow(e.at, value), node });
      open = null;
      view.steps.tool.value = value;
      if (node) view.nodes[node].value = value;
    } else if (e.type === 'tool_end') {
      const { node } = toolName(e.name);
      for (const kept of e.delivered ? [results, delivered] : [results]) {
        // A call that works does not mend one that failed beside it, only a later one does.
        const before = kept.get(e.name);
        if (!(e.ok && before?.turn === turn && !before.ok)) kept.set(e.name, { ...e, turn });
      }
      const value = text('system.v.ms', { ms: e.ms });
      const call = running.get(e.call ?? e.name);
      if (call) Object.assign(call.row, { ok: e.ok, ms: e.ms });
      running.delete(e.call ?? e.name);
      const others = [...running.values()];
      if (others.length > 0) {
        view.steps.tool.value = others.at(-1)!.row.text;
      } else {
        replace('active', 'ok'); // the model starts again with `analyzing`, after all tools of the turn
        // A failure stays on the step and the tool until the same tool is called again and works.
        const latest = [...results.values()];
        const lost = latest.some((r) => !r.delivered);
        view.steps.tool = { state: latest.every((r) => r.ok) ? 'ok' : 'failed', value,
          note: lost ? text('system.note.notDelivered') : null };
        // The gateway is as the latest call found it, whichever tool that was for.
        view.nodes.gateway = e.delivered ? { state: 'ok', value: toolList } : { state: 'failed', value: null };
        view.edges['app-gateway'] = view.nodes.gateway.state;
      }
      if (node && !others.some((o) => o.node === node)) {
        // A call that the gateway did not deliver says nothing about the tool.
        const own = [...delivered.values()].filter((r) => toolName(r.name).node === node);
        const state = own.length === 0 ? 'unknown' : own.every((r) => r.ok) ? 'ok' : 'failed';
        view.nodes[node] = { state, value: e.delivered ? value : null };
        view.edges[`gateway-${node}`] = state;
      }
    } else if (e.type === 'chunk') {
      if (view.steps.answer.state === 'active') continue;
      firstText ??= text('system.v.firstChunk', { s: seconds(e.at) });
      begin(e.at, 'answer', text('system.step.ask.answer'));
      view.steps.answer.value = firstText;
      view.nodes.browser.value = firstText;
    } else if (e.type === 'done') {
      const total = text('system.v.seconds', { s: seconds(e.at) });
      close(true);
      replace('active', 'ok');
      replace('idle', 'unused');
      view.steps.answer = { state: 'ok', value: total, note: firstText };
      view.nodes.browser = { state: 'ok', value: total };
    } else if (e.type === 'error' || e.type === 'stopped') {
      // Stopped by the visitor, nothing has failed: what was under way has no result.
      const failed = e.type === 'error';
      const end = failed ? 'failed' : 'unknown';
      if (failed) close(false);
      else for (const s of Object.values(view.steps)) if (s.state === 'active') s.note = text('system.v.stopped');
      replace('active', end);
      replace('idle', 'unknown');
      // The answer was cut off, also when a tool or the model had followed its first text.
      if (firstText) {
        view.steps.answer.state = end;
        log.findLast((r) => r.text.key === 'system.step.ask.answer')!.ok = failed ? false : null;
      }
    }
  }
  return { ...view, log };
}
