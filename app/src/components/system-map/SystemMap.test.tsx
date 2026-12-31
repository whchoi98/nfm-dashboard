import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { STATUS } from '@/lib/chart-tokens';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import { EDGES, FLOWS, NODES, VIEW_BOX, type FlowId } from '@/lib/system-map/map';
import { askState, collectState, traceState, type MapView, type SystemPayload } from '@/lib/system-map/state';
import { SystemMap } from './SystemMap';

const payload = (over: Partial<SystemPayload> = {}): SystemPayload => ({
  checkedAt: '2026-12-30T03:08:20Z',
  collect: {
    cycleTs: '2026-12-30T03:05:00Z', ageSeconds: 200,
    stats: { started: 60, succeeded: 60, failed: 0, throttled: 0, rows: 332 },
  },
  history: [],
  archive: { errors: 0, iteratorAgeMs: 3000, incomingRecords: 664, freshnessSeconds: 330 },
  judge: { cycleTs: '2026-12-30T03:05:00Z', sending: true, waitingSince: null, lastMessageAt: '2026-12-30T01:00:00Z' },
  ...over,
});
const traceDone = traceState({
  status: 'done', totalMs: 412, pop: 'ICN57-P1',
  server: { serverMs: 240, record: { ok: true, ms: 9 }, flows: { ok: true, ms: 31, cached: false },
    cloudwatch: { ok: true, ms: 220, cached: false } },
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const draw = (flow: FlowId, view: MapView, step: string | null = null, lang: 'ko' | 'en' = 'ko') => {
  render(<LanguageProvider initialLang={lang}><SystemMap flow={flow} view={view} step={step} /></LanguageProvider>);
  return screen.getByRole('img');
};
const node = (id: string) => screen.getByRole('img').querySelector<SVGGElement>(`[data-node="${id}"]`)!;
/** File of the AWS icon of a node, null for a part with an icon of our own. */
const iconOf = (id: string) => node(id).querySelector('image')?.getAttribute('href') ?? null;
const moving = () => [...screen.getByRole('img').querySelectorAll('[data-moving]')].map((e) => e.getAttribute('data-edge'));
/** Where the drawn line of an edge begins, and the tip of its arrowhead. */
const ends = (id: string) => {
  const edge = screen.getByRole('img').querySelector(`[data-edge="${id}"]`)!;
  const first = (selector: string) => edge.querySelector(selector)!.getAttribute('points')!.split(' ')[0];
  return { start: first('polyline'), tip: first('polygon') };
};
const pointsOf = (id: string) => EDGES.find((e) => e.id === id)!.points.map((p) => p.join(','));

describe('SystemMap', () => {
  it('the drawing has role img and a summary sentence', () => {
    const name = draw('collect', collectState(payload(), false)).getAttribute('aria-label')!;
    expect(name).toBe('수집 흐름의 시스템 구조 그림입니다. '
      + '시작: 3분 전; 조회: 60/60, 332행; 저장: 완료; 보관: 최대 330초 대기; 판정: 3분 전; 메시지: 2시간 전 발송.');
  });

  it('the summary names the state of every step that is not in order', () => {
    const late = payload({ collect: { ...payload().collect, ageSeconds: 1500 } });
    const name = draw('collect', collectState(late, false), null, 'en').getAttribute('aria-label')!;
    expect(name).toContain('Start: Delayed, 25 min ago, Collection did not start, or stopped before saving;');
    expect(name).toContain('Query: Not available, 60/60, 332 rows, As of the last collection;');
  });

  it('the summary says that a step without a value is in order', () => {
    const answered = askState([{ at: 0, type: 'sent' }, { at: 900, type: 'chunk' }]);
    const name = draw('ask', answered).getAttribute('aria-label')!;
    expect(name).toContain('전송: 정상; 분류: 아직 측정하지 않음;');
    expect(name).toContain('답변: 진행 중, 첫 글자 0.9초.');
  });

  it('draws all 24 nodes and 25 edges in every flow', () => {
    for (const [flow, view] of [
      ['collect', collectState(payload(), false)], ['trace', traceDone], ['ask', askState([])],
    ] as const) {
      const map = draw(flow, view);
      expect(map.querySelectorAll('[data-node]')).toHaveLength(24);
      expect(map.querySelectorAll('[data-edge]')).toHaveLength(25);
      cleanup();
    }
  });

  it('shows the value of each node, and the word of its state when there is no value', () => {
    draw('trace', traceDone);
    expect(node('browser').textContent).toContain('412 ms');
    expect(node('cloudfront').textContent).toContain('위치 ICN57-P1');
    expect(node('alb').textContent).toContain('네트워크 172 ms');
    expect(node('app').textContent).toContain('서버 240 ms');
    expect(node('dynamodb').textContent).toContain('31 ms');
    cleanup();

    draw('collect', collectState(payload(), false));
    for (const id of ['nfmAgent', 'dnsLogs']) expect(node(id).textContent).toContain('확인할 수 없음');
    // In order and without a value: the name alone. Not part of this flow: the name alone, too.
    expect(node('scheduler').textContent).toBe('스케줄러');
    expect(node('bedrock').textContent).toBe('Bedrock');
  });

  it('delayed and failed nodes have their status colour together with a warning icon', () => {
    const view = collectState(payload({
      archive: { errors: 2, iteratorAgeMs: 3000, incomingRecords: 0, freshnessSeconds: 330 },
    }), false);
    draw('collect', view);
    const fill = (id: string) => node(id).querySelector('rect')!.getAttribute('fill');
    expect(fill('transform')).toBe(STATUS.danger);
    expect(fill('firehose')).toBe(STATUS.warn);
    expect(node('transform').querySelector('.lucide-octagon-alert')).toBeTruthy();
    expect(node('firehose').querySelector('.lucide-triangle-alert')).toBeTruthy();
    expect(node('s3').querySelector('.lucide-octagon-alert, .lucide-triangle-alert')).toBeNull();
    expect(node('transform').textContent).toContain('오류 2건');
    cleanup();

    // Dimmed by the selected step they lose the fill but keep the icon.
    draw('collect', view, 'start');
    expect(fill('transform')).not.toBe(STATUS.danger);
    expect(node('transform').querySelector('.lucide-octagon-alert')).toBeTruthy();
  });

  it('a status is drawn beside the icon of the part, which stays', () => {
    draw('collect', collectState(payload({
      archive: { errors: 2, iteratorAgeMs: 3000, incomingRecords: 664, freshnessSeconds: 330 },
    }), false));
    expect(iconOf('transform')).toBe('/aws-icons/AWS-Lambda.svg');
    const { x, y, w } = NODES.find((n) => n.id === 'transform')!;
    // The mark inside is part of the same shape: it is drawn again on top of the fill, which would cover it.
    const badges = [...node('transform').querySelectorAll('.lucide-octagon-alert')];
    expect(badges.map((b) => b.getAttribute('fill'))).toEqual([STATUS.danger, 'none']);
    const badge = badges[1];
    // On the upper right corner, where no label is.
    expect(Number(badge.getAttribute('x'))).toBeGreaterThan(x + w - 20);
    expect(Number(badge.getAttribute('y'))).toBeLessThan(y);
  });

  it('every AWS service has its official icon, and what is no AWS service has none', () => {
    draw('ask', askState([]));
    const dir = path.resolve(__dirname, '../../../public/aws-icons');
    const drawn = Object.fromEntries(NODES.map((n) => [n.id, iconOf(n.id)]));
    expect(Object.entries(drawn).filter(([, icon]) => !icon).map(([id]) => id).sort())
      .toEqual(['browser', 'decider', 'nfmAgent']);
    expect(drawn).toMatchObject({
      cloudfront: '/aws-icons/Amazon-CloudFront.svg', alb: '/aws-icons/Elastic-Load-Balancing.svg',
      app: '/aws-icons/Amazon-Elastic-Kubernetes-Service.svg', bedrock: '/aws-icons/Amazon-Bedrock.svg',
      gateway: '/aws-icons/Amazon-Bedrock-AgentCore.svg', collector: '/aws-icons/AWS-Lambda.svg',
      nfm: '/aws-icons/Amazon-CloudWatch.svg', scheduler: '/aws-icons/Amazon-EventBridge.svg',
      judge: '/aws-icons/AWS-Lambda.svg', sns: '/aws-icons/Amazon-Simple-Notification-Service.svg',
    });
    const used = new Set(Object.values(drawn).filter(Boolean).map((icon) => path.basename(icon!)));
    expect(readdirSync(dir).filter((f) => f.endsWith('.svg')).sort()).toEqual([...used].sort());
    for (const file of used) expect(readFileSync(path.join(dir, file), 'utf8'), file).toContain('</svg>');
  });

  it.each(['ko', 'en'] as const)('the Decider is recognizable as an AI model in %s', (lang) => {
    draw('ask', askState([]), null, lang);
    expect(node('decider').textContent).toContain('Decider - Strands v2 (Gemma 4)');
    expect(node('decider').querySelector('.lucide-brain-circuit')).toBeTruthy();
  });

  it('a part without a known state has a dashed border', () => {
    draw('collect', collectState(payload(), false));
    expect(node('dnsLogs').querySelector('rect')!.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(node('nfm').querySelector('rect')!.getAttribute('stroke-dasharray')).toBeNull();
  });

  it('names Cognito and Athena as optional paths of a page load', () => {
    draw('trace', traceDone);
    for (const id of ['cognito', 'athena']) expect(node(id).textContent).toContain('선택 경로');
    expect(node('bedrock').textContent).not.toContain('선택 경로');
  });

  it('only the lines of the selected step or of what is under way move', () => {
    draw('collect', collectState(payload(), false));
    expect(moving()).toEqual([]);
    cleanup();
    draw('collect', collectState(payload(), false), 'archive');
    expect(moving().sort()).toEqual([...FLOWS.collect.steps[3].edges].sort());
    cleanup();
    draw('trace', traceState({ status: 'running' }));
    expect(moving().sort()).toEqual([...FLOWS.trace.steps[0].edges].sort());
  });

  it('lines point in request direction, and back to the browser for the response and the answer', () => {
    const forwards = (id: string) => ({ start: pointsOf(id)[0], tip: pointsOf(id).at(-1) });
    const backwards = (id: string) => ({ start: pointsOf(id).at(-1), tip: pointsOf(id)[0] });
    draw('trace', traceDone, 'connect');
    expect(ends('alb-app')).toEqual(forwards('alb-app'));
    cleanup();
    draw('trace', traceDone, 'respond');
    for (const id of FLOWS.trace.steps[3].edges) expect(ends(id), id).toEqual(backwards(id));
    expect(ends('app-dynamodb')).toEqual(forwards('app-dynamodb'));
    cleanup();

    // The same without a selected step, while the answer comes in.
    draw('ask', askState([{ at: 0, type: 'sent' }, { at: 900, type: 'chunk' }]));
    const { edges } = FLOWS.ask.steps.at(-1)!;
    expect(moving().sort()).toEqual([...edges].sort());
    for (const id of edges) expect(ends(id), id).toEqual(backwards(id));
  });

  it('the scroll box can be focused and has a name in both languages', () => {
    for (const [lang, name] of [['ko', '시스템 구조 그림'], ['en', 'System map drawing']] as const) {
      const box = draw('collect', collectState(payload(), false), null, lang).parentElement!;
      expect(screen.getByRole('group', { name })).toBe(box);
      expect(box.tabIndex).toBe(0);
      cleanup();
    }
  });

  it('scrolls to the first part of the step that has a value, or else to its first part', () => {
    // jsdom has no layout: the drawing is as wide as its view box, so 1 px is one unit.
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(VIEW_BOX.width);
    const ui = (flow: FlowId, view: MapView, step: string | null) =>
      <LanguageProvider><SystemMap flow={flow} view={view} step={step} /></LanguageProvider>;
    const at = (id: string) => NODES.find((n) => n.id === id)!.x - 8;
    const known = collectState(payload(), false);
    const { rerender } = render(ui('collect', known, 'query'));
    const box = screen.getByRole('img').parentElement!;
    // Not the NFM agent, which never has one.
    expect(box.scrollLeft).toBeCloseTo(at('nfm'));
    // The same place again after a poll does not undo what the visitor scrolled by hand.
    box.scrollLeft = 20;
    rerender(ui('collect', collectState(payload(), false), 'query'));
    expect(box.scrollLeft).toBe(20);
    rerender(ui('collect', collectState(null, true), 'query'));
    expect(box.scrollLeft).toBe(at('nfmAgent'));

    // Without a chosen step it follows what is under way.
    rerender(ui('ask', askState([{ at: 0, type: 'sent' }, { at: 20, type: 'status', stage: 'connecting' }]), null));
    expect(box.scrollLeft).toBe(at('gateway'));
  });

  it('with prefers-reduced-motion nothing moves', () => {
    const map = draw('collect', collectState(payload(), false), 'query');
    // The stylesheet is the only source of movement: no SVG animation, no inline one.
    expect(map.querySelector('animate, animateMotion, animateTransform, [style*="animation"]')).toBeNull();
    const lines = [...map.querySelectorAll('[data-moving] polyline')];
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(line.classList.contains('system-line-moving')).toBe(true);

    const css = readFileSync(path.resolve(__dirname, '../../app/globals.css'), 'utf8');
    const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{\s*\.system-line-moving \{([^}]*)\}/g)];
    expect(reduced).toHaveLength(1);
    expect(reduced[0][1]).toMatch(/animation: none;/);
    expect(reduced[0][1]).toMatch(/stroke-dasharray: none;/);
    // It has to come after the rule that starts the movement, which has the same specificity.
    expect(css.indexOf('animation: system-line')).toBeGreaterThan(0);
    expect(reduced[0].index).toBeGreaterThan(css.indexOf('animation: system-line'));
  });
});
