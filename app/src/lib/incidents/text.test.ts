import { describe, expect, it } from 'vitest';
import { translator } from '../i18n/translate';
import { eventText, eventsMessage, incidentName, kindsText, moreMessage, snsPayload, summaryMessage } from './text';
import type { FigureConnection, HourSums, Incident, IncidentEvent, IncidentTarget, Known } from './types';

const ko = translator('ko');
const en = translator('en');
const APP = 'https://nfm.whchoi.net';
const START = '2026-12-31T04:05:00Z'; // 13:05 in Korea

const target = (name: string, more: Partial<IncidentTarget> = {}): IncidentTarget => ({
  key: `service:${name}`, name, kind: 'service', namespace: name.split('/')[0], since: START, fresh: true, told: true, ...more,
});
const sums = (more: Partial<HourSums> = {}): HourSums => ({ retrans: 0, timeouts: 0, bytes: 0, buckets: 0, ...more });
const end = (name: string, az: string | null, node: string | null) => ({ name, pod: `${name}-7k2m`, az, node, vpc: 'vpc-0a1b' });
const connection = (a: [string, string | null, string | null], b: [string, string | null, string | null], retrans: number): FigureConnection => ({
  a: end(...a), b: end(...b), port: 6379, category: 'INTER_AZ', cluster: 'shop-01', retrans, timeouts: 0, bytes: 1e8,
});
const A = 'ap-northeast-2a';
const C = 'ap-northeast-2c';

/** The example of the spec. */
const example = (more: Partial<Incident> = {}): Incident => ({
  id: '20261231-0405-7k2m', scope: 'flows', state: 'active', outcome: null, start: START, last: '2026-12-31T04:20:00Z', endedAt: null,
  targets: [target('shop/cart'), target('shop/redis')], kinds: ['retrans'], toldKinds: ['retrans'], peaks: { retrans: 62.89 },
  restarts: 0, nth: 3, noTraffic: false, clusters: ['shop-01'], vpcs: ['vpc-0a1b'], told: true, messageAt: START, sentAt: null, held: null,
  figures: {
    at: '2026-12-31T04:20:00Z', nodes: [], azs: [],
    targets: [
      { key: 'service:shop/cart', name: 'shop/cart', rates: { retrans: { value: 62.89, bar: 10 } }, now: sums({ retrans: 28, bytes: 445_200_000, buckets: 7 }), before: sums() },
      { key: 'service:shop/redis', name: 'shop/redis', rates: { retrans: { value: 40, bar: 10 } }, now: sums({ retrans: 28, bytes: 700_000_000, buckets: 7 }), before: sums() },
    ],
    connections: [
      connection(['shop/cart', A, 'i-0aaa'], ['shop/redis', C, 'i-0bbb'], 28),
      connection(['shop/cart', A, 'i-0ccc'], ['shop/api', A, 'i-0ddd'], 0),
    ],
  },
  analysis: {
    ko: '재전송이 노드 한 대로 가는 연결에 몰려 있습니다. 같은 AZ의 다른 노드에는 재전송이 없습니다.\n먼저 그 노드의 네트워크 대역폭과 ENI 상태를 확인하세요.',
    en: 'The retransmissions are on the connections to one node.', at: START,
  },
  ...more,
});
const started: IncidentEvent = {
  incident: '20261231-0405-7k2m', at: START, kind: 'start', targets: ['service:shop/cart', 'service:shop/redis'], kinds: ['retrans'],
  rates: { retrans: { value: 62.89, bar: 10 } }, delivery: 'pending',
};
const about = (more: Partial<IncidentEvent>): IncidentEvent => ({ ...started, ...more });
const message = (incident: Incident, ...events: IncidentEvent[]) => eventsMessage(ko, [{ incident, events }], APP);
const first = (body: string) => body.split('\n')[0];
const row = (body: string, label: string) => body.split('\n').find((l) => l.startsWith(label))?.slice(label.length).trim();

describe('the message of a new incident', () => {
  it('is the example of the spec', () => {
    expect(message(example(), started)).toEqual({
      subject: '[NFM 위험] shop/cart 재전송 증가',
      body: `shop/cart와 shop/redis 사이에서 재전송이 1GB당 63건 발생했습니다. 기준은 10건입니다.

시작      2026-12-31 13:05
최근 1시간  재전송 28건, 전송량 0.45GB, 5분 구간 12개 중 7개에서 발생
위치      클러스터 shop-01, VPC vpc-0a1b, ap-northeast-2a와 ap-northeast-2c 사이, 노드 2대
반복      지난 7일 동안 3번째

AI 1차 분석
재전송이 노드 한 대로 가는 연결에 몰려 있습니다. 같은 AZ의 다른 노드에는 재전송이 없습니다.
먼저 그 노드의 네트워크 대역폭과 ENI 상태를 확인하세요.

자세히: https://nfm.whchoi.net/incidents?id=20261231-0405-7k2m`,
    });
  });

  it('leaves out what is not there: analysis, figures', () => {
    const { body } = message(example({ analysis: null, figures: null, clusters: [], vpcs: [], nth: 1 }), started);
    expect(body).toBe(`shop/cart, shop/redis에서 재전송이 1GB당 63건 발생했습니다. 기준은 10건입니다.

시작  2026-12-31 13:05
반복  지난 7일 동안 처음

자세히: https://nfm.whchoi.net/incidents?id=20261231-0405-7k2m`);
  });

  it('says between only when the two are connected', () => {
    const apart = example();
    apart.figures!.connections = [connection(['shop/cart', A, null], ['shop/api', A, null], 5), connection(['shop/redis', A, null], ['shop/api', A, null], 5)];
    expect(first(message(apart, started).body)).toMatch(/^shop\/cart, shop\/redis에서 /);
    // A service that talks to itself connects no two of them.
    apart.figures!.connections = [connection(['shop/cart', A, null], ['shop/cart', A, null], 5)];
    expect(first(message(apart, started).body)).toMatch(/^shop\/cart, shop\/redis에서 /);
    const three = example({ targets: ['shop/cart', 'shop/redis', 'shop/api'].map((n) => target(n)) });
    expect(first(message(three, about({ targets: three.targets.map((t) => t.key) })).body)).toMatch(/^shop\/cart, shop\/redis, shop\/api에서 /);
    const one = message(example(), about({ targets: ['service:shop/cart'] }));
    expect(first(one.body)).toMatch(/^shop\/cart에서 /);
    const many = example({ targets: ['a', 'b', 'c', 'd', 'e'].map((n) => target(n)) });
    expect(first(message(many, about({ targets: many.targets.map((t) => t.key) })).body)).toMatch(/^a, b, c 외 2곳에서 /);
  });

  it('names both kinds with their thresholds, and the sums of the worst target', () => {
    const i = example({ kinds: ['retrans', 'timeout'] });
    i.figures!.targets[0].now = sums({ retrans: 28, timeouts: 1234, bytes: 12_345_000_000, buckets: 12 });
    const { subject, body } = message(i, about({ kinds: ['retrans', 'timeout'], rates: { retrans: { value: 1234.4, bar: 10 }, timeout: { value: 99.6, bar: 5 } } }));
    expect(subject).toBe('[NFM 위험] shop/cart 재전송 증가, 타임아웃 증가');
    expect(body.split('\n').slice(0, 2)).toEqual([
      'shop/cart와 shop/redis 사이에서 재전송이 1GB당 1,234건 발생했습니다. 기준은 10건입니다.',
      'shop/cart와 shop/redis 사이에서 타임아웃이 1GB당 100건 발생했습니다. 기준은 5건입니다.',
    ]);
    expect(row(body, '최근 1시간')).toBe('재전송 28건, 타임아웃 1,234건, 전송량 12GB, 5분 구간 12개 중 12개에서 발생');
  });

  it('takes the sums of the target with the highest rate', () => {
    const i = example();
    i.figures!.targets.reverse();
    expect(row(message(i, started).body, '최근 1시간')).toContain('전송량 0.45GB');
  });

  it('does not invent a value that is not there', () => {
    expect(first(message(example(), about({ rates: {} })).body)).toBe('shop/cart와 shop/redis 사이에서 재전송이 기준의 두 배를 넘었습니다.');
  });

  it('describes the place by the connections with events only', () => {
    const i = example({ clusters: ['one', 'two'], vpcs: ['vpc-1', 'vpc-2'] });
    const at = (...connections: FigureConnection[]) => {
      i.figures!.connections = connections;
      return row(message(i, started).body, '위치');
    };
    const both = '클러스터 one, two, VPC vpc-1, vpc-2';
    expect(at(connection(['x', A, 'n1'], ['y', A, 'n1'], 3))).toBe(`${both}, ap-northeast-2a 안, 노드 1대`);
    expect(at(connection(['x', A, 'n1'], ['y', A, 'n2'], 3), connection(['x', C, 'n3'], ['y', A, 'n1'], 2))).toBe(`${both}, AZ ap-northeast-2a, ap-northeast-2c, 노드 3대`);
    expect(at(connection(['x', A, 'n1'], ['y', C, 'n2'], 3), connection(['x', C, 'n3'], ['y', A, 'n4'], 2))).toBe(`${both}, ap-northeast-2a와 ap-northeast-2c 사이, 노드 4대`);
    // The other end is outside: only one side has a place.
    expect(at(connection(['x', A, 'n1'], ['y', null, null], 3))).toBe(`${both}, AZ ap-northeast-2a, 노드 1대`);
    expect(at(connection(['x', null, null], ['y', null, null], 3))).toBe(both);
    expect(at(connection(['x', A, 'n1'], ['y', A, 'n1'], 0))).toBe(both);
  });

  it('is a warning for a missing service and tells what it had', () => {
    const i = example({ targets: [target('shop/cart')], kinds: ['missing'] });
    i.figures!.connections = [];
    i.figures!.targets = [{ key: 'service:shop/cart', name: 'shop/cart', rates: {}, now: sums(), before: sums({ bytes: 1_204_000_000 }) }];
    const { subject, body } = message(i, about({ targets: ['service:shop/cart'], kinds: ['missing'], rates: {} }));
    expect(subject).toBe('[NFM 주의] shop/cart 트래픽 없음');
    expect(first(body)).toBe('shop/cart의 트래픽이 관측되지 않습니다. 그 앞 1시간의 전송량은 1.20GB였습니다.');
    expect(row(body, '최근 1시간')).toBeUndefined();
    expect(row(body, '위치')).toBe('클러스터 shop-01, VPC vpc-0a1b');
    // The traffic of one of two services is not that of both.
    i.targets.push(target('shop/api'));
    expect(first(message(i, about({ targets: ['service:shop/cart', 'service:shop/api'], kinds: ['missing'], rates: {} })).body))
      .toBe('shop/cart, shop/api의 트래픽이 관측되지 않습니다.');
    // Figures are of the start, so a later message does not repeat them.
    expect(message(i, about({ kind: 'kind', targets: ['service:shop/cart'], kinds: ['missing'], rates: {} })).body.split('\n')[1])
      .toBe('shop/cart의 트래픽이 관측되지 않습니다.');
  });

  it('names the monitor whose network AWS reports as degraded', () => {
    const i = example({ scope: 'health', targets: [target('shop-eks', { kind: 'monitor' })], kinds: ['nhi'], figures: null, analysis: null, vpcs: [] });
    const { subject, body } = message(i, about({ targets: ['service:shop-eks'], kinds: ['nhi'], rates: {} }));
    expect(subject).toBe('[NFM 위험] shop-eks 네트워크 상태 저하');
    expect(first(body)).toBe('AWS가 shop-eks 모니터의 네트워크 상태를 저하로 표시했습니다.');
  });
});

describe('the message of a change', () => {
  it('says what is new and leaves out the hour of the start', () => {
    const i = example({ targets: [target('shop/cart'), target('shop/redis'), target('shop/api')] });
    const { subject, body } = message(i, about({ kind: 'target', targets: ['service:shop/api'], rates: { retrans: { value: 41, bar: 10 } } }));
    expect(subject).toBe('[NFM 위험] shop/cart의 이상에 shop/api 추가');
    // The new one was recorded first, but nobody was told of it until now.
    expect(message(example(), about({ kind: 'target', targets: ['service:shop/cart'] })).subject).toBe('[NFM 위험] shop/redis의 이상에 shop/cart 추가');
    expect(body).toBe(`이미 기록된 이상에 새 대상이 추가되었습니다.
shop/api에서 재전송이 1GB당 41건 발생했습니다. 기준은 10건입니다.

대상  shop/cart, shop/redis, shop/api
시작  2026-12-31 13:05
위치  클러스터 shop-01, VPC vpc-0a1b
반복  지난 7일 동안 3번째

자세히: https://nfm.whchoi.net/incidents?id=20261231-0405-7k2m`);
  });

  it('says which kind is new', () => {
    const { subject, body } = message(example(), about({ kind: 'kind', kinds: ['timeout'], rates: { timeout: { value: 22, bar: 5 } } }));
    expect(subject).toBe('[NFM 위험] shop/cart의 이상에 타임아웃 추가');
    expect(body.split('\n').slice(0, 2)).toEqual([
      '이미 기록된 이상에 다른 종류의 문제가 추가되었습니다.',
      'shop/cart와 shop/redis 사이에서 타임아웃이 1GB당 22건 발생했습니다. 기준은 5건입니다.',
    ]);
  });

  it('says how much worse it is', () => {
    const { subject, body } = message(example(), about({
      kind: 'worse', rates: { retrans: { value: 200, bar: 10 } }, worse: { kind: 'retrans', value: 200, before: 62.89 },
    }));
    expect(subject).toBe('[NFM 위험] shop/cart 재전송 악화');
    expect(first(body)).toBe('shop/cart와 shop/redis 사이에서 재전송이 1GB당 200건으로 늘었습니다. 앞서 가장 높았던 값은 63건이고 기준은 10건입니다.');
  });

  it('puts the weightiest change of one incident into the subject and all of them into the text', () => {
    const { subject, body } = message(example(),
      about({ kind: 'kind', kinds: ['timeout'], rates: { timeout: { value: 22, bar: 5 } } }),
      about({ kind: 'worse', rates: { retrans: { value: 200, bar: 10 } }, worse: { kind: 'retrans', value: 200, before: 63 } }));
    expect(subject).toBe('[NFM 위험] shop/cart 재전송 악화');
    expect(body).toContain('다른 종류의 문제가 추가되었습니다');
    expect(body.match(/시작 /g)).toHaveLength(1);
    expect(body.match(/자세히:/g)).toHaveLength(1);
  });
});

describe('several incidents in one message', () => {
  const missing = example({ id: 'm', targets: [target('a/gone')], kinds: ['missing'], figures: null, analysis: null });
  const mild = example({ id: 'l', targets: [target('b/mild')], analysis: null });
  const parts = [
    { incident: missing, events: [about({ incident: 'm', targets: ['service:a/gone'], kinds: ['missing'], rates: {} })] },
    { incident: mild, events: [about({ incident: 'l', targets: ['service:b/mild'], rates: { retrans: { value: 21, bar: 10 } } })] },
    { incident: example(), events: [started] },
  ];

  it('starts with the most severe one', () => {
    const { subject, body } = eventsMessage(ko, parts, APP);
    expect(subject).toBe('[NFM 위험] shop/cart 재전송 증가 외 2건');
    expect(body.split('\n').filter((l) => /^\d\. /.test(l))).toEqual(['1. shop/cart 재전송 증가', '2. b/mild 재전송 증가', '3. a/gone 트래픽 없음']);
    expect(body.match(/\/incidents\?id=(\w+)/g)?.map((l) => l.slice(14))).toEqual(['20261231', 'l', 'm']);
    expect(body).not.toMatch(/\n\n\n/);
  });

  const order = (...list: [Partial<Incident>, Partial<IncidentEvent>][]) =>
    eventsMessage(ko, list.map(([i, e]) => ({ incident: example({ figures: null, analysis: null, ...i }), events: [about({ rates: {}, ...e })] })), APP)
      .body.match(/id=\w+/g)?.map((l) => l.slice(3));

  it('puts the health of the network first, then by how far above the threshold, a missing service last', () => {
    const rate = (value: number) => ({ rates: { retrans: { value, bar: 10 } } });
    expect(order(
      [{ id: 'gone', start: '2026-12-31T04:00:00Z' }, { kinds: ['missing'] }], [{ id: 'novalue', start: '2026-12-31T04:06:00Z' }, {}],
      [{ id: 'early', start: '2026-12-31T04:01:00Z' }, rate(21)], [{ id: 'high', start: '2026-12-31T04:06:00Z' }, rate(90)],
      [{ id: 'health', start: '2026-12-31T04:06:00Z' }, { kinds: ['nhi'] }],
    )).toEqual(['health', 'high', 'early', 'novalue', 'gone']);
  });

  it('is the same whatever the order of the events', () => {
    expect(eventsMessage(ko, [...parts].reverse(), APP)).toEqual(eventsMessage(ko, parts, APP));
    expect(order([{ id: 'b' }, {}], [{ id: 'a' }, {}], [{ id: 'c', start: '2026-12-31T04:00:00Z' }, {}])).toEqual(['c', 'a', 'b']);
  });
});

describe('the subject', () => {
  it.each([ko, en])('stays under 100 characters on one line, whatever the names', (t) => {
    const long = `team/${'x'.repeat(240)}-frontend`;
    const other = `${'y'.repeat(200)}\n\u0007end`;
    const i = example({ targets: [target(long), target(other)] });
    for (const e of [started, about({ kind: 'target', targets: [`service:${other}`] }), about({ kind: 'kind', kinds: ['timeout'] })]) {
      const { subject } = eventsMessage(t, [{ incident: i, events: [e] }, { incident: { ...i, id: 'b' }, events: [e] }], APP);
      expect(subject.length).toBeLessThan(100);
      expect(subject.length).toBeGreaterThan(80);
      expect(subject).not.toMatch(/\p{Cc}/u);
    }
    // Both ends of a name stay, because Pods of one team begin alike.
    expect(message(i, started).subject).toMatch(/^\[NFM 위험\] team\/x+\.\.\.x+-frontend 재전송 증가$/);
  });

  it('keeps a name that fits', () => {
    expect(message(example({ targets: [target('a'.repeat(80))] }), about({ targets: [] })).subject).toContain('a'.repeat(80));
  });
});

describe('what leaves the dashboard', () => {
  it('has no address of a named target and no account id', () => {
    const { body } = message(example(), started);
    expect(body).not.toMatch(/\d{1,3}(\.\d{1,3}){3}/);
    expect(body).not.toMatch(/\d{12}/);
  });

  it('joins no words with dots, dashes or arrows', () => {
    const all = [message(example(), started), moreMessage(ko, APP), moreMessage(en, APP)].map((m) => m.subject + m.body).join('');
    expect(all).not.toMatch(/[·•–—→←↔]/);
  });

  it('is a text for mail and a custom notification for a chat', () => {
    const m = message(example(), started);
    const payload = JSON.parse(snsPayload(m));
    expect(Object.keys(payload)).toEqual(['default', 'email', 'https']);
    expect(payload.default).toBe(m.body);
    expect(payload.email).toBe(m.body);
    expect(JSON.parse(payload.https)).toEqual({
      version: '1.0', source: 'custom', content: { textType: 'client-markdown', title: m.subject, description: m.body },
    });
  });

  it('keeps the limit of a chat notification, the mail stays whole', () => {
    const m = { subject: 's', body: `${'가'.repeat(9000)}` };
    const payload = JSON.parse(snsPayload(m));
    expect(payload.email).toHaveLength(9000);
    expect(JSON.parse(payload.https).content.description.length).toBeLessThanOrEqual(8000);
  });
});

describe('moreMessage', () => {
  it('says that there is more and where', () => {
    expect(moreMessage(ko, `${APP}/`)).toEqual({
      subject: '[NFM] 이상이 더 있습니다',
      body: '오늘 메시지를 20건 보냈습니다. 자정까지 생기는 이상은 이력에만 기록합니다.\n\n이상 이력: https://nfm.whchoi.net/incidents',
    });
  });
});

describe('summaryMessage', () => {
  const NOW = '2026-12-31T00:00:30Z'; // 09:00 in Korea
  const old = (id: string, more: Partial<Incident & { owner: string | null }> = {}) =>
    ({ ...example({ id, start: '2026-12-29T04:05:00Z', last: '2026-12-30T23:50:00Z' }), owner: null, ...more });
  const input = (incidents: ReturnType<typeof old>[], known: Known[] = []) => ({ basis: '2026-12-30T23:55:00Z', incidents, known, now: NOW, appUrl: APP });

  it('lists what goes on, stopped or ended, with owner and lost traffic', () => {
    const m = summaryMessage(ko, input([
      old('c', { state: 'ended', endedAt: '2026-12-30T10:00:00Z', targets: [target('c/ended')], owner: 'kim' }),
      old('b', { state: 'stopped', targets: [target('b/stopped')], noTraffic: true }),
      old('a', { owner: 'hong' }),
      old('0', { targets: [target('d/later')], toldKinds: ['retrans', 'timeout'], start: '2026-12-30T04:05:00Z' }),
    ]))!;
    expect(m.subject).toBe('[NFM 요약] 2026-12-31: 진행 중 2건, 멈춤 1건, 종료 1건');
    expect(m.body).toBe(`2026-12-31 08:55까지 수집한 데이터로 판정했습니다.

진행 중 2건
- shop/cart, shop/redis: 재전송, 2026-12-29 13:05 시작, 담당 hong
- d/later: 재전송, 타임아웃, 2026-12-30 13:05 시작, 담당자 없음

멈춤 1건
- b/stopped: 재전송, 2026-12-29 13:05 시작, 담당자 없음, 트래픽 없음

최근 24시간에 종료 1건
- c/ended: 재전송, 2026-12-29 13:05 시작, 담당 kim

이상 이력: https://nfm.whchoi.net/incidents`);
  });

  it('says of a missing service that it did not return', () => {
    const gone = old('a', { state: 'ended', outcome: 'notReturned', endedAt: '2026-12-30T10:00:00Z', toldKinds: ['missing'], targets: [target('a/gone')], noTraffic: true });
    expect(summaryMessage(ko, input([gone]))!.body).toContain('- a/gone: 사라진 서비스, 2026-12-29 13:05 시작, 담당자 없음, 돌아오지 않음\n');
  });

  it('leaves out what ended more than a day ago', () => {
    expect(summaryMessage(ko, input([old('a', { state: 'ended', endedAt: '2026-12-30T00:00:29Z' })]))).toBeNull();
  });

  it('only counts known problems and those that were only recorded', () => {
    const until = '2027-01-05T00:00:00Z';
    const known: Known[] = [{ target: 'service:k', kind: 'retrans', until, by: 'hong' }];
    const quiet = { told: false, toldKinds: [], held: 'short' as const };
    const m = summaryMessage(ko, input([
      old('a'), old('k', { targets: [target('k')] }), old('q1', quiet), old('q2', { ...quiet, last: '2026-12-30T00:00:29Z' }),
    ], known))!;
    expect(m.subject).toBe('[NFM 요약] 2026-12-31: 진행 중 1건');
    expect(m.body).toContain('\n\n알고 있는 문제로 표시한 이상 1건과 최근 24시간에 기록만 한 이상 1건은 적지 않았습니다.\n\n');
  });

  it('writes nothing when there is nothing to list', () => {
    expect(summaryMessage(ko, input([]))).toBeNull();
    expect(summaryMessage(ko, input([old('q', { told: false, toldKinds: [] })]))).toBeNull();
    expect(summaryMessage(ko, input([old('k', { targets: [target('k')] })], [{ target: 'service:k', kind: 'retrans', until: '2027-01-05T00:00:00Z', by: 'hong' }]))).toBeNull();
  });

  it('stays readable with many incidents', () => {
    const m = summaryMessage(ko, input(Array.from({ length: 50 }, (_, i) => old(`i${i}`))))!;
    expect(m.body.match(/^- /gm)).toHaveLength(21);
    expect(m.body).toContain('- 외 30건');
  });
});

describe('names and the timeline', () => {
  it('names an incident by the first target somebody was told of', () => {
    expect(incidentName({ targets: [target('a', { told: false }), target('b')] })).toBe('b');
    expect(incidentName({ targets: [target('a', { told: false })] })).toBe('a');
  });

  it('names the kinds', () => {
    expect(kindsText(ko, ['retrans', 'timeout', 'spike', 'missing', 'nhi'])).toBe('재전송, 타임아웃, 급증, 사라진 서비스, 네트워크 상태 저하');
    expect(kindsText(en, ['retrans', 'missing'])).toBe('Retransmissions, Missing service');
  });

  it('writes one line for every kind of event', () => {
    const inc = example();
    const line = (more: Partial<IncidentEvent>, t = ko) => eventText(t, about(more), inc);
    expect(line({})).toBe('시작: shop/cart, shop/redis, 재전송 62.9/GB');
    expect(line({}, en)).toBe('Started: shop/cart, shop/redis, Retransmissions 62.9/GB');
    expect(line({ kind: 'raised' })).toBe('메시지를 보내는 조건에 해당: shop/cart, shop/redis, 재전송 62.9/GB');
    expect(line({ kind: 'target', targets: ['service:shop/redis'], kinds: ['spike'], rates: undefined })).toBe('새 대상: shop/redis, 급증');
    expect(line({ kind: 'kind', kinds: ['timeout'], rates: { timeout: { value: 22, bar: 5 } } })).toBe('새 종류: shop/cart, shop/redis, 타임아웃 22.0/GB');
    expect(line({ kind: 'worse', rates: { retrans: { value: 200, bar: 10 } }, worse: { kind: 'retrans', value: 200, before: 62.89 } }))
      .toBe('악화: shop/cart, shop/redis, 재전송 200.0/GB, 앞서 가장 높았던 값 62.9/GB');
    const bare = { targets: undefined, kinds: undefined, rates: undefined };
    expect(line({ ...bare, kind: 'stop' })).toBe('멈춤');
    expect(line({ ...bare, kind: 'restart' })).toBe('다시 시작');
    expect(line({ ...bare, kind: 'end' })).toBe('종료');
    expect(line({ ...bare, kind: 'take', by: 'hong' })).toBe('hong: 담당을 맡음');
    expect(line({ ...bare, kind: 'release', by: 'hong' })).toBe('hong: 담당을 놓음');
    expect(line({ ...bare, kind: 'note', by: 'hong', text: '{by} <b>' })).toBe('hong: {by} <b>');
    expect(line({ ...bare, kind: 'known', by: 'hong', kinds: ['retrans'], until: '2027-01-05T15:00:00Z' })).toBe('hong: 2027-01-06 00:00까지 알고 있는 문제로 표시');
    expect(line({ ...bare, kind: 'unknown', by: 'hong' })).toBe('hong: 알고 있는 문제 표시를 없앰');
  });

  it('shows the key of a target that the incident does not have', () => {
    expect(eventText(ko, about({ targets: ['service:x/y'] }), example())).toContain('x/y');
  });
});
