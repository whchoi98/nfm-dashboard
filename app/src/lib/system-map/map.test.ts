import { describe, expect, it } from 'vitest';
import { translate } from '../i18n/translate';
import ko from '../i18n/translations/ko.json';
import en from '../i18n/translations/en.json';
import {
  EDGES, FLOWS, ICON_SPACE, LABEL_PX, NODES, NODE_IDS, ROLE_GROUPS, VALUE_PX, VIEW_BOX, textWidth,
  type MapEdge, type MapNode,
} from './map';

const dicts: Record<'ko' | 'en', Record<string, string>> = { ko, en };
const byId = new Map(NODES.map((n) => [n.id, n]));
const node = (id: string) => byId.get(id as MapNode['id'])!;

type Segment = { ax: number; ay: number; bx: number; by: number; edge: MapEdge };
const segments = (e: MapEdge): Segment[] =>
  e.points.slice(1).map(([bx, by], i) => ({ ax: e.points[i][0], ay: e.points[i][1], bx, by, edge: e }));
const lo = Math.min;
const hi = Math.max;

/** True when the segment enters the interior of the node; running along its border counts too. */
const touches = (s: Segment, n: MapNode) =>
  hi(s.ax, s.bx) >= n.x && lo(s.ax, s.bx) <= n.x + n.w && hi(s.ay, s.by) >= n.y && lo(s.ay, s.by) <= n.y + n.h;
const entersInterior = (s: Segment, n: MapNode) =>
  hi(s.ax, s.bx) > n.x && lo(s.ax, s.bx) < n.x + n.w && hi(s.ay, s.by) > n.y && lo(s.ay, s.by) < n.y + n.h;
const onBorder = ([x, y]: [number, number], n: MapNode) =>
  x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h &&
  (x === n.x || x === n.x + n.w || y === n.y || y === n.y + n.h);

describe('roles', () => {
  it('every part of the drawing is introduced once', () => {
    expect(ROLE_GROUPS.flatMap((g) => g.nodes).sort()).toEqual([...NODE_IDS].sort());
  });

  it.each(['ko', 'en'] as const)('every group and part has its text in %s', (lang) => {
    const keys = ROLE_GROUPS.flatMap((g) => [g.labelKey, ...g.nodes.map((id) => `system.role.${id}`)]);
    expect(keys.filter((key) => !dicts[lang][key])).toEqual([]);
  });
});

describe('textWidth', () => {
  it('counts 1em for Hangul and full-width characters and 0.62em for the rest', () => {
    expect(textWidth('수집', 10)).toBeCloseTo(20);
    expect(textWidth('Ａ', 10)).toBeCloseTo(10);
    expect(textWidth('ab 1', 10)).toBeCloseTo(24.8);
  });
});

describe('system map', () => {
  it('defines each of the 24 nodes and 25 edges once and every edge id is <from>-<to>', () => {
    expect(NODE_IDS).toHaveLength(24);
    expect(NODES.map((n) => n.id).sort()).toEqual([...NODE_IDS].sort());
    expect(EDGES).toHaveLength(25);
    expect(new Set(EDGES.map((e) => e.id)).size).toBe(25);
    for (const e of EDGES) expect(e.id).toBe(`${e.from}-${e.to}`);
    expect(EDGES.map((e) => e.id).sort()).toEqual([
      'browser-cloudfront', 'cloudfront-alb', 'alb-app', 'browser-cognito', 'app-bedrock', 'app-gateway', 'app-decider',
      'gateway-toolNetwork', 'gateway-toolNfm', 'gateway-toolDdb', 'app-cloudwatch', 'app-dynamodb', 'app-athena',
      'athena-s3', 'dynamodb-transform', 'transform-firehose', 'firehose-s3', 'scheduler-collector',
      'nfmAgent-nfm', 'nfm-collector', 'dnsLogs-collector', 'collector-dynamodb',
      'scheduler-judge', 'dynamodb-judge', 'judge-sns',
    ].sort());
  });

  it('nodes stay inside the view box and keep at least 12 px between each other', () => {
    for (const n of NODES) {
      expect(n.x, n.id).toBeGreaterThanOrEqual(0);
      expect(n.y, n.id).toBeGreaterThanOrEqual(0);
      expect(n.x + n.w, n.id).toBeLessThanOrEqual(VIEW_BOX.width);
      expect(n.y + n.h, n.id).toBeLessThanOrEqual(VIEW_BOX.height);
    }
    for (const [i, a] of NODES.entries()) {
      for (const b of NODES.slice(i + 1)) {
        const gapX = hi(b.x - (a.x + a.w), a.x - (b.x + b.w));
        const gapY = hi(b.y - (a.y + a.h), a.y - (b.y + b.h));
        expect(hi(gapX, gapY), `${a.id} / ${b.id}`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it('an edge starts and ends on the border of its nodes and crosses no other node', () => {
    for (const e of EDGES) {
      expect(onBorder(e.points[0], node(e.from)), `${e.id} start`).toBe(true);
      expect(onBorder(e.points[e.points.length - 1], node(e.to)), `${e.id} end`).toBe(true);
      for (const s of segments(e)) {
        // Exactly one coordinate changes: horizontal or vertical, and not of zero length.
        expect((s.ax === s.bx) !== (s.ay === s.by), `${e.id} orthogonal`).toBe(true);
        for (const n of NODES) {
          const own = n.id === e.from || n.id === e.to;
          expect(own ? entersInterior(s, n) : touches(s, n), `${e.id} through ${n.id}`).toBe(false);
        }
      }
    }
  });

  it('edges do not cross and only share a line when they share a node', () => {
    const all = EDGES.flatMap(segments);
    const crossings = new Set<string>();
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) {
        if (a.edge === b.edge) continue;
        const shared = [a.edge.from, a.edge.to].some((id) => id === b.edge.from || id === b.edge.to);
        const aFlat = a.ay === a.by;
        const bFlat = b.ay === b.by;
        if (aFlat !== bFlat) {
          const [h, v] = aFlat ? [a, b] : [b, a];
          const inside = v.ax > lo(h.ax, h.bx) && v.ax < hi(h.ax, h.bx) && h.ay > lo(v.ay, v.by) && h.ay < hi(v.ay, v.by);
          if (inside) crossings.add(`${v.ax},${h.ay}`);
        } else if (!shared) {
          const sameLine = aFlat ? a.ay === b.ay : a.ax === b.ax;
          const [a1, a2, b1, b2] = aFlat ? [a.ax, a.bx, b.ax, b.bx] : [a.ay, a.by, b.ay, b.by];
          const overlap = lo(hi(a1, a2), hi(b1, b2)) - hi(lo(a1, a2), lo(b1, b2));
          expect(sameLine && overlap >= 0, `${a.edge.id} on ${b.edge.id}`).toBe(false);
        }
      }
    }
    expect([...crossings]).toEqual([]);
  });

  it('every step uses existing nodes and edges, and both ends of its edges are in the step', () => {
    const edges = new Map(EDGES.map((e) => [e.id, e]));
    expect(Object.values(FLOWS).map((f) => f.steps.map((s) => s.id))).toEqual([
      ['start', 'query', 'store', 'archive', 'judge', 'notify'],
      ['connect', 'cache', 'read', 'respond'],
      ['send', 'decide', 'figures', 'prepare', 'think', 'tool', 'answer'],
    ]);
    expect([FLOWS.collect.optional, FLOWS.trace.optional, FLOWS.ask.optional])
      .toEqual([[], ['cognito', 'athena'], []]);
    for (const [id, flow] of Object.entries(FLOWS)) {
      expect(flow.id).toBe(id);
      for (const n of flow.optional) expect(byId.has(n), n).toBe(true);
      for (const step of flow.steps) {
        expect(step.nodes.length).toBeGreaterThan(0);
        for (const n of step.nodes) expect(byId.has(n), `${id}.${step.id} ${n}`).toBe(true);
        for (const edgeId of step.edges) {
          const e = edges.get(edgeId);
          expect(e, edgeId).toBeDefined();
          expect(step.nodes).toContain(e!.from);
          expect(step.nodes).toContain(e!.to);
        }
      }
    }
  });

  it('only the steps that bring something back run against the request direction', () => {
    const backwards = Object.values(FLOWS).flatMap((f) => f.steps.filter((s) => s.backwards).map((s) => `${f.id}.${s.id}`));
    expect(backwards).toEqual(['trace.respond', 'ask.answer']);
  });

  it.each(['ko', 'en'] as const)('every name and explanation is translated in %s', (lang) => {
    const keys = [
      ...NODES.map((n) => n.labelKey),
      ...Object.values(FLOWS).flatMap((f) => [f.labelKey, ...f.steps.flatMap((s) => [s.labelKey, s.bodyKey])]),
      'nav.system', 'system.ask.cost',
      ...['stopped', 'lastCycle', 'judgeBehind', 'lastJudged', 'onePod', 'flowsCached', 'metricsCached', 'bothCached', 'notDelivered',
        'unsure', 'noFigures', 'noDecider']
        .map((k) => `system.note.${k}`),
      ...['active', 'delayed', 'failed', 'unknown', 'unused', 'idle'].map((k) => `system.state.${k}`),
    ];
    for (const k of keys) expect(dicts[lang][k], k).toBeTruthy();
  });

  it.each([
    ['ko', '흐름', '로그인', '기다린'], ['en', 'flows', 'login', 'waiting'],
  ] as const)('the texts of a page load say what each number contains in %s', (lang, flows, login, waiting) => {
    const body = (step: string) => dicts[lang][`system.stepBody.trace.${step}`];
    const cacheUsed = body('read').split('. ')
      .filter((s) => s.toLowerCase().includes(dicts[lang]['system.v.cacheUsed'].toLowerCase()));
    // Said of the flows and of CloudWatch, never of DynamoDB as a whole: its collection record is always read.
    expect(cacheUsed).toHaveLength(2);
    expect(cacheUsed[0]).toContain(flows);
    expect(cacheUsed[1]).toContain('CloudWatch');
    // What happens before the reads start is part of "network".
    expect(body('connect')).toContain(login);
    expect(body('connect')).toContain(waiting);
  });

  it.each(['ko', 'en'] as const)('labels fit their node with 12 px padding in %s', (lang) => {
    for (const n of NODES) {
      expect(textWidth(dicts[lang][n.labelKey], LABEL_PX), n.id).toBeLessThanOrEqual(n.w - 12 - ICON_SPACE);
    }
  });

  // Any system.v.* value or state word may be shown on any node, so each has to fit the narrowest.
  it.each(['ko', 'en'] as const)('the longest value text fits its node in %s', (lang) => {
    const keys = Object.keys(dicts[lang]).filter((k) => k.startsWith('system.v.') || k.startsWith('system.state.'));
    expect(keys.filter((k) => k.startsWith('system.v.')).length).toBeGreaterThan(0);
    const narrowest = Math.min(...NODES.map((n) => n.w));
    for (const k of keys) {
      const names = [...new Set(dicts[lang][k].match(/(?<=\{)\w+/g) ?? [])];
      const value = translate(lang, k, Object.fromEntries(names.map((name) => [name, '1234'])));
      expect(textWidth(value, VALUE_PX), `${k}: ${value}`).toBeLessThanOrEqual(narrowest - 12);
    }
  });

  it.each(['ko', 'en'] as const)('no value text uses the word of a state in %s', (lang) => {
    // Design 5.1 words the partial failure this way: it counts failed queries while the step reads delayed.
    const allowed = ['system.v.partialFail'];
    const entries = Object.entries(dicts[lang]);
    const states = entries.filter(([k]) => k.startsWith('system.state.')).map(([, v]) => v.toLowerCase());
    const clashes = entries
      .filter(([k, v]) => k.startsWith('system.v.') && !allowed.includes(k) && states.some((w) => v.toLowerCase().includes(w)))
      .map(([k]) => k);
    expect(clashes).toEqual([]);
  });

  it('the tool nodes fit the longest gateway tool name', () => {
    // The longest name in tools/create_gateway.py.
    const longest = 'get_path_trace_methodology';
    for (const id of ['toolNetwork', 'toolNfm', 'toolDdb']) {
      expect(textWidth(longest, VALUE_PX), id).toBeLessThanOrEqual(node(id).w - 12);
    }
  });
});
