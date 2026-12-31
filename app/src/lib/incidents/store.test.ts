import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_STATE } from './rules';
import {
  act, commit, ConflictError, delivered, getIncident, judgeStatus, listIncidents, NotFoundError, readEvents, readIncidents, readJudge,
  setAnalysis, withheld,
} from './store';
import type { Incident, IncidentEvent, IncidentTarget, JudgeState } from './types';

const db = mockClient(DynamoDBDocumentClient);
const NOW = '2026-12-31T04:10:20.123Z';
const TTL = Math.floor(Date.parse(NOW) / 1000) + 400 * 86_400;

beforeEach(() => {
  db.reset();
  db.on(TransactWriteCommand).resolves({});
  db.on(UpdateCommand).resolves({});
  db.on(QueryCommand).resolves({ Items: [] });
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ['Date'] });
});
afterEach(() => { vi.useRealTimers(); });

const target = (name: string): IncidentTarget => ({ key: `service:${name}`, name, kind: 'service', namespace: 'shop', since: '', fresh: true, told: true });
const incident = (id: string, more: Partial<Incident> = {}): Incident => ({
  id, scope: 'flows', state: 'active', outcome: null, start: '2026-12-31T04:05:00Z', last: '2026-12-31T04:05:00Z', endedAt: null,
  targets: [target('a')], kinds: ['retrans'], toldKinds: ['retrans'], peaks: { retrans: 62.89 }, restarts: 0, nth: 1, noTraffic: false,
  clusters: [], vpcs: [], told: true, messageAt: NOW, sentAt: null, held: null, figures: null, analysis: null, ...more,
});
const event = (id: string, more: Partial<IncidentEvent> = {}): IncidentEvent => ({ incident: id, at: '2026-12-31T04:05:00Z', kind: 'start', delivery: 'pending', ...more });
const state = (more: Partial<JudgeState> = {}): JudgeState => ({ ...FIRST_STATE, rev: 7, ...more });
const info = (i: Incident) => ({ pk: `INC#${i.id}`, sk: 'info', month: 'MONTH#2026-12', ttl: 1, ...i });

type Op = { Put?: { TableName?: string; Item?: Record<string, unknown>; ConditionExpression?: string; ExpressionAttributeValues?: Record<string, unknown> };
  Update?: { Key?: Record<string, unknown>; UpdateExpression?: string; ExpressionAttributeNames?: Record<string, string>; ExpressionAttributeValues?: Record<string, unknown> } };
const writes = () => db.commandCalls(TransactWriteCommand).map((c) => c.args[0].input.TransactItems as Op[]);
/** What an update sets, by attribute. */
const sets = ({ Update }: Op) => Object.fromEntries((Update!.UpdateExpression!.replace(/^SET /, '').split(', ')).map((part) => {
  const [name, value] = part.split(' = ');
  return [Update!.ExpressionAttributeNames![name], Update!.ExpressionAttributeValues![value]];
}));
const canceled = (code: string) => new TransactionCanceledException({ message: 'x', $metadata: {}, CancellationReasons: [{ Code: 'None' }, { Code: code }] });

describe('commit', () => {
  it('writes state, incidents and events in one transaction', async () => {
    const next = await commit(state(), { state: state({ rev: 3, cycleTs: 'c' }), incidents: [incident('i1', { sentAt: 'old' })], events: [event('i1'), event('i1', { kind: 'worse', seq: 2 })] });
    expect(next).toEqual(state({ rev: 8, cycleTs: 'c' }));
    const [ops] = writes();
    expect(ops).toHaveLength(4);
    expect(ops[0].Update!.Key).toEqual({ pk: 'INC#i1', sk: 'info' });
    expect(sets(ops[0])).toMatchObject({ id: 'i1', month: 'MONTH#2026-12', start: '2026-12-31T04:05:00Z', ttl: TTL, peaks: { retrans: 62.89 } });
    // These two belong to others: an older copy must not undo them.
    expect(Object.keys(sets(ops[0]))).not.toEqual(expect.arrayContaining(['sentAt']));
    expect(Object.keys(sets(ops[0]))).not.toEqual(expect.arrayContaining(['analysis']));
    expect(ops[1].Put!.Item).toEqual({ pk: 'INC#i1', sk: 'EV#2026-12-31T04:05:00Z#start', ttl: TTL, ...event('i1') });
    expect(ops[2].Put!.Item!.sk).toBe('EV#2026-12-31T04:05:00Z#worse#2');
    expect(ops[3].Put).toMatchObject({
      TableName: 'nfm-incidents', Item: { pk: 'STATE', sk: 'judge', rev: 8, cycleTs: 'c' }, ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': 7 },
    });
    expect(ops[3].Put!.Item).not.toHaveProperty('ttl');
  });

  it('creates the state only when there is none', async () => {
    await commit(FIRST_STATE, { state: FIRST_STATE, incidents: [], events: [] });
    const [[{ Put }]] = writes();
    expect(Put!.ConditionExpression).toBe('attribute_not_exists(pk)');
    expect(Put!.ExpressionAttributeValues).toBeUndefined();
  });

  it('writes the state last when the rows need more than one transaction', async () => {
    await commit(state(), { state: state(), incidents: [], events: Array.from({ length: 230 }, (_, i) => event(`i${i}`)) });
    const groups = writes();
    expect(groups.map((g) => g.length)).toEqual([100, 100, 31]);
    expect(groups.flat().map((o) => o.Put!.Item!.pk)).toEqual([...Array.from({ length: 230 }, (_, i) => `INC#i${i}`), 'STATE']);
  });

  it('fits exactly one transaction with 99 rows', async () => {
    await commit(state(), { state: state(), incidents: [], events: Array.from({ length: 99 }, (_, i) => event(`i${i}`)) });
    expect(writes().map((g) => g.length)).toEqual([100]);
    db.resetHistory();
    await commit(state(), { state: state(), incidents: [], events: Array.from({ length: 100 }, (_, i) => event(`i${i}`)) });
    expect(writes().map((g) => g.length)).toEqual([100, 1]);
  });

  it('says when somebody else wrote in between, and passes on every other error', async () => {
    db.on(TransactWriteCommand).rejects(canceled('ConditionalCheckFailed'));
    await expect(commit(state(), { state: state(), incidents: [], events: [] })).rejects.toBeInstanceOf(ConflictError);
    db.on(TransactWriteCommand).rejects(canceled('ProvisionedThroughputExceeded'));
    await expect(commit(state(), { state: state(), incidents: [], events: [] })).rejects.toBeInstanceOf(TransactionCanceledException);
  });
});

describe('readJudge', () => {
  it('starts with an empty state', async () => {
    db.on(GetCommand).resolves({});
    expect(await readJudge()).toEqual({ state: FIRST_STATE, open: [], known: [] });
    expect(db.commandCalls(BatchGetCommand)).toHaveLength(0);
  });

  it('reads the state, the open incidents and everything that is marked as known', async () => {
    const open = [{ id: 'i1', absent: 0, gone: {} }];
    db.on(GetCommand).resolves({ Item: { pk: 'STATE', sk: 'judge', ...state({ open }) } });
    db.on(BatchGetCommand).resolves({ Responses: { 'nfm-incidents': [info(incident('i1'))] } });
    db.on(QueryCommand)
      .resolvesOnce({ Items: [{ pk: 'KNOWN', sk: 'service:a#retrans', target: 'service:a', kind: 'retrans', until: 'u', by: 'hong', ttl: 1 }], LastEvaluatedKey: { pk: 'KNOWN' } })
      .resolvesOnce({ Items: [{ pk: 'KNOWN', sk: 'service:b#timeout', target: 'service:b', kind: 'timeout', until: 'u', by: 'kim', ttl: 1 }] });
    expect(await readJudge()).toEqual({
      state: state({ open }), open: [incident('i1')],
      known: [{ target: 'service:a', kind: 'retrans', until: 'u', by: 'hong' }, { target: 'service:b', kind: 'timeout', until: 'u', by: 'kim' }],
    });
    expect(db.commandCalls(GetCommand)[0].args[0].input.ConsistentRead).toBe(true);
    expect(db.commandCalls(BatchGetCommand)[0].args[0].input.RequestItems!['nfm-incidents'].ConsistentRead).toBe(true);
  });
});

describe('batches', () => {
  it('read more than a hundred rows and what was left over', async () => {
    const ids = Array.from({ length: 130 }, (_, i) => `i${i}`);
    let first = true;
    db.on(BatchGetCommand).callsFake(({ RequestItems }) => {
      const keys = RequestItems['nfm-incidents'].Keys as { pk: string; sk: string }[];
      expect(keys.length).toBeLessThanOrEqual(100);
      const served = first ? keys.slice(0, 60) : keys;
      first = false;
      return {
        Responses: { 'nfm-incidents': served.map(({ pk }) => info(incident(pk.slice(4)))) },
        ...(served.length < keys.length ? { UnprocessedKeys: { 'nfm-incidents': { Keys: keys.slice(60) } } } : {}),
      };
    });
    expect((await readIncidents(ids)).map((i) => i.id).sort()).toEqual([...ids].sort());
  });

  it('give up instead of asking for ever', async () => {
    db.on(BatchGetCommand).callsFake(({ RequestItems }) => ({ Responses: {}, UnprocessedKeys: RequestItems }));
    await expect(readIncidents(['i1'])).rejects.toThrow('nfm-incidents');
  });

  it('find the events of a message', async () => {
    db.on(BatchGetCommand).resolves({ Responses: { 'nfm-incidents': [{ pk: 'x', sk: 'y', ttl: 1, ...event('i1') }] } });
    expect(await readEvents([{ id: 'i1', at: '2026-12-31T04:05:00Z', event: 'start' }, { id: 'i1', at: 'b', event: 'worse', seq: 2 }])).toEqual([event('i1')]);
    expect(db.commandCalls(BatchGetCommand)[0].args[0].input.RequestItems!['nfm-incidents'].Keys).toEqual([
      { pk: 'INC#i1', sk: 'EV#2026-12-31T04:05:00Z#start' }, { pk: 'INC#i1', sk: 'EV#b#worse#2' },
    ]);
  });
});

describe('a message that is done', () => {
  const waiting = state({ outbox: [
    { kind: 'more', at: 'x' },
    { kind: 'events', at: 'y', refs: [{ id: 'i1', at: 'a', event: 'start' }, { id: 'i1', at: 'a', event: 'worse', seq: 2 }, { id: 'i2', at: 'a', event: 'start' }] },
  ] });

  it('marks events and incidents and leaves the outbox', async () => {
    const next = await delivered(waiting, 1, NOW);
    expect(next).toEqual({ ...waiting, rev: 8, outbox: [{ kind: 'more', at: 'x' }], lastMessageAt: NOW });
    const [ops] = writes();
    expect(ops.slice(0, 3).map((o) => [o.Update!.Key!.sk, sets(o)])).toEqual([
      ['EV#a#start', { delivery: 'sent', sentAt: NOW }], ['EV#a#worse#2', { delivery: 'sent', sentAt: NOW }], ['EV#a#start', { delivery: 'sent', sentAt: NOW }],
    ]);
    expect(ops.slice(3, 5).map((o) => [o.Update!.Key, sets(o)])).toEqual([
      [{ pk: 'INC#i1', sk: 'info' }, { sentAt: NOW }], [{ pk: 'INC#i2', sk: 'info' }, { sentAt: NOW }],
    ]);
    expect(ops[5].Put!.Item).toMatchObject({ pk: 'STATE', rev: 8 });
    expect(ops).toHaveLength(6);
  });

  it('needs only the state for a message without events', async () => {
    expect((await delivered(waiting, 0, NOW)).outbox).toEqual([waiting.outbox[1]]);
    expect(writes()[0]).toHaveLength(1);
  });

  it('keeps the reason when it is not sent any more', async () => {
    const next = await withheld(waiting, 1, 'off');
    expect(next).toEqual({ ...waiting, rev: 8, outbox: [{ kind: 'more', at: 'x' }] });
    expect(sets(writes()[0][0])).toEqual({ delivery: 'held', held: 'off' });
    expect(sets(writes()[0][3])).toEqual({ held: 'off' });
  });
});

describe('setAnalysis', () => {
  it('writes only the analysis', async () => {
    await setAnalysis('i1', { ko: 'k', en: 'e', at: NOW });
    const input = db.commandCalls(UpdateCommand)[0].args[0].input;
    expect(input).toMatchObject({ Key: { pk: 'INC#i1', sk: 'info' }, UpdateExpression: 'SET #analysis = :analysis', ExpressionAttributeValues: { ':analysis': { ko: 'k', en: 'e', at: NOW } } });
  });
});

describe('listIncidents', () => {
  const row = (i: Incident) => {
    const { figures: _, analysis: __, ...rest } = info(i);
    return rest;
  };

  it('asks every month in which an incident of the period can have begun', async () => {
    await listIncidents({ from: '2026-12-24T00:00:00Z', to: '2027-01-02T00:00:00Z' });
    const inputs = db.commandCalls(QueryCommand).map((c) => c.args[0].input);
    const months = inputs.map((i) => i.ExpressionAttributeValues![':month']);
    expect(months).toHaveLength(new Set(months).size);
    expect(months).toEqual(expect.arrayContaining(['MONTH#2025-11', 'MONTH#2026-02', 'MONTH#2026-12', 'MONTH#2027-01']));
    expect(months).not.toContain('MONTH#2027-02');
    expect(inputs[0]).toMatchObject({ IndexName: 'byMonth', KeyConditionExpression: '#month = :month AND #start <= :to' });
    // One that has not ended is in every period after its start.
    expect(inputs[0].FilterExpression).toBe('attribute_not_exists(#state) OR #state <> :ended OR #endedAt >= :from');
    expect(inputs[0].ExpressionAttributeValues).toMatchObject({ ':from': '2026-12-24T00:00:00Z', ':to': '2027-01-02T00:00:00Z', ':ended': 'ended' });
  });

  it('puts the owner to the incident, newest first, over all pages', async () => {
    db.on(QueryCommand).callsFake(({ ExpressionAttributeValues: v, ExclusiveStartKey }) => {
      if (v[':month'] === 'MONTH#2026-11') return { Items: [row(incident('old', { start: '2026-11-02T00:00:00Z' }))] };
      if (v[':month'] !== 'MONTH#2026-12') return { Items: [] };
      return ExclusiveStartKey
        ? { Items: [{ pk: 'INC#i1', sk: 'people', owner: 'hong', month: v[':month'], start: 'x' }, row(incident('i2', { start: '2026-12-31T05:00:00Z' }))] }
        : { Items: [row(incident('i1'))], LastEvaluatedKey: { pk: 'x' } };
    });
    const rows = await listIncidents({ from: '2026-12-01T00:00:00Z', to: '2026-12-31T23:00:00Z' });
    expect(rows.map((r) => [r.id, r.owner])).toEqual([['i2', null], ['i1', 'hong'], ['old', null]]);
    const { figures: _, analysis: __, ...bare } = incident('i1');
    expect(rows[1]).toEqual({ ...bare, owner: 'hong' });
  });

  it('reads only the open ones for the home', async () => {
    db.on(GetCommand).resolves({ Item: { pk: 'STATE', sk: 'judge', ...state({ open: [{ id: 'i1', absent: 0, gone: {} }, { id: 'i2', absent: 5, gone: {} }] }) } });
    db.on(BatchGetCommand).resolves({ Responses: { 'nfm-incidents': [info(incident('i1')), info(incident('i2', { state: 'stopped' })), { pk: 'INC#i2', sk: 'people', owner: 'kim' }] } });
    const rows = await listIncidents({ open: true });
    expect(rows.map((r) => [r.id, r.owner])).toEqual([['i1', null], ['i2', 'kim']]);
    expect(rows[0]).not.toHaveProperty('figures');
    expect(db.commandCalls(QueryCommand)).toHaveLength(0);
  });
});

describe('getIncident', () => {
  it('is null for an unknown id', async () => {
    expect(await getIncident('nope')).toBeNull();
  });

  it('has the events in order, the owner and what is known of its targets', async () => {
    const i = incident('i1', { targets: [target('a'), target('b')] });
    const mark = (t: string, until: string) => ({ pk: 'KNOWN', sk: `${t}#retrans`, target: t, kind: 'retrans', until, by: 'hong', ttl: 1 });
    db.on(QueryCommand).callsFake(({ ExpressionAttributeValues: v }) => (v[':pk'] === 'KNOWN'
      ? { Items: [mark('service:a', '2027-01-01T00:00:00Z'), mark('service:b', NOW), mark('service:c', '2027-01-01T00:00:00Z'),
        { ...mark('service:a', '2027-01-01T00:00:00Z'), sk: 'service:a#timeout', kind: 'timeout' }] }
      : { Items: [
        { pk: 'INC#i1', sk: 'EV#2026-12-31T04:05:00.100Z#note', ttl: 1, ...event('i1', { kind: 'note', at: '2026-12-31T04:05:00.100Z', by: 'hong', text: 'x', delivery: undefined }) },
        { pk: 'INC#i1', sk: 'EV#2026-12-31T04:05:00Z#start', ttl: 1, ...event('i1') },
        info(i), { pk: 'INC#i1', sk: 'people', owner: 'hong' },
      ] }));
    const detail = (await getIncident('i1'))!;
    expect(detail.incident).toEqual(i);
    expect(detail.owner).toBe('hong');
    expect(detail.events.map((e) => e.kind)).toEqual(['start', 'note']);
    expect(detail.events[0]).toEqual(event('i1'));
    expect(detail.known).toEqual([{ target: 'service:a', kind: 'retrans', until: '2027-01-01T00:00:00Z', by: 'hong' }]);
  });
});

describe('act', () => {
  beforeEach(() => { db.on(GetCommand).resolves({ Item: info(incident('i1', { targets: [target('a'), target('b')], kinds: ['retrans', 'spike'] })) }); });
  const written = () => writes().flat();

  it('refuses an incident that does not exist', async () => {
    db.on(GetCommand).resolves({});
    await expect(act('x', { action: 'take' }, 'hong', NOW)).rejects.toBeInstanceOf(NotFoundError);
    expect(writes()).toEqual([]);
  });

  it('takes and releases without touching the row of the judge', async () => {
    await act('i1', { action: 'take' }, 'hong', NOW);
    expect(written().map((o) => o.Put!.Item)).toEqual([
      { pk: 'INC#i1', sk: 'people', owner: 'hong', at: NOW, month: 'MONTH#2026-12', start: '2026-12-31T04:05:00Z', ttl: TTL },
      { pk: 'INC#i1', sk: `EV#${NOW}#take`, incident: 'i1', at: NOW, kind: 'take', by: 'hong', ttl: TTL },
    ]);
    // Two people in the same millisecond must not overwrite each other in the timeline.
    expect(written()[1].Put!.ConditionExpression).toBe('attribute_not_exists(pk)');
    db.resetHistory();
    await act('i1', { action: 'release' }, 'hong', NOW);
    expect(written().map((o) => [o.Put!.Item!.owner, o.Put!.Item!.kind])).toEqual([[null, undefined], [undefined, 'release']]);
  });

  it('keeps a note as it is', async () => {
    await act('i1', { action: 'note', text: '<b>x</b>' }, 'hong', NOW);
    expect(written().map((o) => o.Put!.Item)).toEqual([{ pk: 'INC#i1', sk: `EV#${NOW}#note`, incident: 'i1', at: NOW, kind: 'note', by: 'hong', text: '<b>x</b>', ttl: TTL }]);
  });

  it('marks every target with every kind as known, for at most 30 days', async () => {
    await act('i1', { action: 'known', until: '2027-01-05T00:00:00.000Z' }, 'hong', NOW);
    const rows = written().map((o) => o.Put!.Item!);
    expect(rows.slice(0, -1).map((r) => [r.pk, r.sk, r.until, r.by])).toEqual(
      ['service:a#retrans', 'service:a#spike', 'service:b#retrans', 'service:b#spike'].map((sk) => ['KNOWN', sk, '2027-01-05T00:00:00.000Z', 'hong']));
    expect(rows.at(-1)).toMatchObject({ kind: 'known', until: '2027-01-05T00:00:00.000Z', targets: ['service:a', 'service:b'], kinds: ['retrans', 'spike'] });
    db.resetHistory();
    await act('i1', { action: 'known', until: '2028-01-01T00:00:00.000Z' }, 'hong', NOW);
    expect(written().map((o) => o.Put!.Item!.until)).toEqual(Array(5).fill('2027-01-30T04:10:20.123Z'));
  });

  it('ends the mark now instead of deleting it', async () => {
    db.on(QueryCommand).resolves({ Items: [
      { pk: 'KNOWN', sk: 'service:a#retrans', target: 'service:a', kind: 'retrans', until: '2027-01-05T00:00:00Z', by: 'hong' },
      { pk: 'KNOWN', sk: 'service:b#retrans', target: 'service:b', kind: 'retrans', until: '2026-12-01T00:00:00Z', by: 'hong' },
      { pk: 'KNOWN', sk: 'service:c#retrans', target: 'service:c', kind: 'retrans', until: '2027-01-05T00:00:00Z', by: 'hong' },
    ] });
    await act('i1', { action: 'unknown' }, 'kim', NOW);
    expect(written().map((o) => [o.Put!.Item!.sk, o.Put!.Item!.until])).toEqual([['service:a#retrans', NOW], [`EV#${NOW}#unknown`, undefined]]);
  });
});

describe('judgeStatus', () => {
  it('tells what the other pages show', async () => {
    db.on(GetCommand).resolves({ Item: { pk: 'STATE', sk: 'judge', ...state({ cycleTs: 'c', sendingSince: 's', lastMessageAt: 'l', outbox: [{ kind: 'more', at: 'w' }] }) } });
    expect(await judgeStatus()).toEqual({ cycleTs: 'c', sending: true, waitingSince: 'w', lastMessageAt: 'l' });
    db.on(GetCommand).resolves({});
    expect(await judgeStatus()).toEqual({ cycleTs: null, sending: false, waitingSince: null, lastMessageAt: null });
  });
});

it('never deletes: the history is what is kept', () => {
  expect(readFileSync(join(__dirname, 'store.ts'), 'utf8')).not.toMatch(/Delete/);
});
