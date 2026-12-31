// The table of the incidents (ADR-021). Server only: the judge writes the state, the incidents and
// their events, people write owner, notes and marks in rows of their own, so neither can undo the
// other. Nothing is ever removed here; rows expire 400 days after their last change.
import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand,
  type BatchGetCommandInput, type BatchGetCommandOutput, type QueryCommandInput, type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { FIRST_STATE, type Step } from './rules';
import {
  KNOWN_MAX_DAYS, type EventKind, type HeldReason, type Incident, type IncidentAction, type IncidentDetail, type IncidentEvent,
  type IncidentRow, type JudgeState, type JudgeStatus, type Known, type Outbox,
} from './types';

const TABLE = process.env.TABLE_INCIDENTS ?? 'nfm-incidents';
const KEEP_DAYS = 400;
const DAY_MS = 86_400_000;
/** Limits of DynamoDB for one transaction and one batch. */
const GROUP = 100;
const BATCH_TRIES = 5;
const STATE_KEY = { pk: 'STATE', sk: 'judge' };

/** Somebody else wrote the state since it was read. */
export class ConflictError extends Error {}
export class NotFoundError extends Error {}

type Row = Record<string, unknown> & { pk: string; sk: string };
type Key = { pk: string; sk: string };
type Write = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

let client: DynamoDBDocumentClient | undefined;
const db = () => (client ??= DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION ?? 'ap-northeast-2' }), { marshallOptions: { removeUndefinedValues: true } }));

const expiry = () => Math.floor(Date.now() / 1000) + KEEP_DAYS * 86_400;
const monthOf = (at: string) => `MONTH#${at.slice(0, 7)}`;
const infoKey = (id: string): Key => ({ pk: `INC#${id}`, sk: 'info' });
const eventKey = ({ id, at, event, seq }: { id: string; at: string; event: EventKind; seq?: number }): Key =>
  ({ pk: `INC#${id}`, sk: `EV#${at}#${event}${seq ? `#${seq}` : ''}` });

/** A row without what belongs to the table. */
function bare<T>(row: Row): T {
  const { pk: _pk, sk: _sk, ttl: _ttl, month: _month, ...rest } = row;
  return rest as T;
}
const incidentOf = (row: Row): Incident => ({ ...bare<Incident>(row), sentAt: (row.sentAt as string) ?? null, analysis: (row.analysis as Incident['analysis']) ?? null });
function rowOf(incident: Incident, owner: string | null): IncidentRow {
  const { figures: _figures, analysis: _analysis, ...rest } = incident;
  return { ...rest, owner };
}

// ---------------------------------------------------------------- reading

async function query(input: Omit<QueryCommandInput, 'TableName'>): Promise<Row[]> {
  const rows: Row[] = [];
  let from: QueryCommandInput['ExclusiveStartKey'];
  do {
    const page = await db().send(new QueryCommand({ TableName: TABLE, ...input, ExclusiveStartKey: from }));
    rows.push(...(page.Items ?? []) as Row[]);
    from = page.LastEvaluatedKey;
  } while (from);
  return rows;
}

async function rowsOf(keys: Key[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < keys.length; i += GROUP) {
    let request: BatchGetCommandInput['RequestItems'] = { [TABLE]: { Keys: keys.slice(i, i + GROUP), ConsistentRead: true } };
    for (let tries = 0; request?.[TABLE]?.Keys?.length; tries++) {
      if (tries === BATCH_TRIES) throw new Error(`${TABLE}: ${request[TABLE].Keys.length} rows were not read`);
      if (tries) await new Promise((done) => setTimeout(done, 50 * 2 ** tries));
      const page: BatchGetCommandOutput = await db().send(new BatchGetCommand({ RequestItems: request }));
      rows.push(...(page.Responses?.[TABLE] ?? []) as Row[]);
      request = page.UnprocessedKeys;
    }
  }
  return rows;
}

async function readState(): Promise<JudgeState> {
  const { Item } = await db().send(new GetCommand({ TableName: TABLE, Key: STATE_KEY, ConsistentRead: true }));
  return Item ? { ...FIRST_STATE, ...bare<JudgeState>(Item as Row) } : FIRST_STATE;
}

const readKnown = async (): Promise<Known[]> =>
  (await query({ KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': 'KNOWN' }, ConsistentRead: true })).map((r) => bare<Known>(r));

export const readIncidents = async (ids: string[]): Promise<Incident[]> => (await rowsOf(ids.map(infoKey))).map(incidentOf);

export const readEvents = async (refs: Extract<Outbox, { kind: 'events' }>['refs']): Promise<IncidentEvent[]> =>
  (await rowsOf(refs.map(eventKey))).map((r) => bare<IncidentEvent>(r));

/** What a run starts from. `open` are the incidents that have not ended. */
export async function readJudge(): Promise<{ state: JudgeState; open: Incident[]; known: Known[] }> {
  const state = await readState();
  const [open, known] = await Promise.all([readIncidents(state.open.map((o) => o.id)), readKnown()]);
  return { state, open, known };
}

export async function judgeStatus(): Promise<JudgeStatus> {
  const { cycleTs, sendingSince, outbox, lastMessageAt } = await readState();
  return { cycleTs, sending: sendingSince !== null, waitingSince: outbox[0]?.at ?? null, lastMessageAt };
}

function withOwners(rows: Row[]): IncidentRow[] {
  const owners = new Map(rows.filter((r) => r.sk === 'people').map((r) => [r.pk, (r.owner as string) ?? null]));
  return rows.filter((r) => r.sk === 'info').map((r) => rowOf(incidentOf(r), owners.get(r.pk) ?? null));
}

/** Incidents that overlap a period, newest first, or only those that have not ended. */
export async function listIncidents(which: { from: string; to: string } | { open: true }): Promise<IncidentRow[]> {
  if ('open' in which) {
    const { open } = await readState();
    return withOwners(await rowsOf(open.flatMap(({ id }) => [infoKey(id), { ...infoKey(id), sk: 'people' }])));
  }
  const { from, to } = which;
  // One that began long before the period can still overlap it. A month has about 130 rows.
  const months: string[] = [];
  const first = new Date(Date.parse(from) - KEEP_DAYS * DAY_MS);
  for (let m = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth())); m.getTime() <= Date.parse(to); m.setUTCMonth(m.getUTCMonth() + 1)) {
    months.push(monthOf(m.toISOString()));
  }
  const rows = await Promise.all(months.map((month) => query({
    IndexName: 'byMonth', KeyConditionExpression: '#month = :month AND #start <= :to',
    // The row of the owner has no state.
    FilterExpression: 'attribute_not_exists(#state) OR #state <> :ended OR #endedAt >= :from',
    ExpressionAttributeNames: { '#month': 'month', '#start': 'start', '#state': 'state', '#endedAt': 'endedAt' },
    ExpressionAttributeValues: { ':month': month, ':to': to, ':from': from, ':ended': 'ended' },
  })));
  return withOwners(rows.flat()).sort((x, y) => y.start.localeCompare(x.start) || y.id.localeCompare(x.id));
}

export async function getIncident(id: string): Promise<IncidentDetail | null> {
  const [rows, known] = await Promise.all([
    // Consistent, because the answer to an action shows what it wrote.
    query({ KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': infoKey(id).pk }, ConsistentRead: true }), readKnown(),
  ]);
  const info = rows.find((r) => r.sk === 'info');
  if (!info) return null;
  const incident = incidentOf(info);
  return {
    incident, owner: (rows.find((r) => r.sk === 'people')?.owner as string) ?? null,
    events: rows.filter((r) => r.sk.startsWith('EV#')).map((r) => bare<IncidentEvent>(r)).sort((x, y) => Date.parse(x.at) - Date.parse(y.at)),
    known: marksOf(incident, known, new Date().toISOString()),
  };
}

/** The marks that hold for a target and a kind of this incident. */
const marksOf = (incident: Incident, known: Known[], now: string) => known.filter((k) =>
  Date.parse(k.until) > Date.parse(now) && incident.kinds.includes(k.kind) && incident.targets.some((t) => t.key === k.target));

// ---------------------------------------------------------------- writing

const put = (item: Row, more: Partial<NonNullable<Write['Put']>> = {}): Write => ({ Put: { TableName: TABLE, Item: item, ...more } });

/** Sets single attributes, so that an older copy of a row never undoes what somebody else wrote. */
function setting(key: Key, values: Record<string, unknown>) {
  const names = Object.keys(values).filter((name) => values[name] !== undefined);
  return {
    TableName: TABLE, Key: key, UpdateExpression: `SET ${names.map((n) => `#${n} = :${n}`).join(', ')}`,
    ExpressionAttributeNames: Object.fromEntries(names.map((n) => [`#${n}`, n])),
    ExpressionAttributeValues: Object.fromEntries(names.map((n) => [`:${n}`, values[n]])),
  };
}

async function transact(writes: Write[]): Promise<void> {
  try {
    await db().send(new TransactWriteCommand({ TransactItems: writes }));
  } catch (error) {
    const lost = error instanceof TransactionCanceledException && error.CancellationReasons?.some((r) => r.Code === 'ConditionalCheckFailed');
    throw lost ? new ConflictError(`${TABLE}: changed by somebody else`, { cause: error }) : error;
  }
}

/**
 * Writes rows and the state, the state in the last transaction: a run that is cut off before it is
 * repeated, and ids and keys are the same then.
 */
async function writeState(prev: JudgeState, next: JudgeState, rows: Write[]): Promise<JudgeState> {
  const state = { ...next, rev: prev.rev + 1 };
  const writes = [...rows, put({ ...STATE_KEY, ...state }, prev.rev === 0 ? { ConditionExpression: 'attribute_not_exists(pk)' }
    : { ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': prev.rev } })];
  for (let i = 0; i < writes.length; i += GROUP) await transact(writes.slice(i, i + GROUP));
  return state;
}

/** Stores what a judgement changed. Returns the state as it is stored. */
export function commit(prev: JudgeState, { state, incidents, events }: Step): Promise<JudgeState> {
  const ttl = expiry();
  return writeState(prev, state, [
    ...incidents.map(({ sentAt: _sentAt, analysis: _analysis, ...rest }): Write =>
      ({ Update: setting(infoKey(rest.id), { ...rest, month: monthOf(rest.start), ttl }) })),
    ...events.map((e) => put({ ...eventKey({ ...e, id: e.incident, event: e.kind }), ...e, ttl })),
  ]);
}

function settle(prev: JudgeState, index: number, state: Partial<JudgeState>, event: Partial<IncidentEvent>, incident: Partial<Incident>) {
  const entry = prev.outbox[index];
  const refs = entry.kind === 'events' ? entry.refs : [];
  return writeState(prev, { ...prev, ...state, outbox: prev.outbox.filter((_, i) => i !== index) }, [
    ...refs.map((ref): Write => ({ Update: setting(eventKey(ref), event) })),
    ...[...new Set(refs.map((ref) => ref.id))].map((id): Write => ({ Update: setting(infoKey(id), incident) })),
  ]);
}

/** The message at `index` of the outbox was sent. */
export const delivered = (prev: JudgeState, index: number, sentAt: string): Promise<JudgeState> =>
  settle(prev, index, { lastMessageAt: sentAt }, { delivery: 'sent', sentAt }, { sentAt });

/** The message at `index` of the outbox is not sent any more. */
export const withheld = (prev: JudgeState, index: number, held: HeldReason): Promise<JudgeState> =>
  settle(prev, index, {}, { delivery: 'held', held }, { held });

export async function setAnalysis(id: string, analysis: NonNullable<Incident['analysis']>): Promise<void> {
  await db().send(new UpdateCommand(setting(infoKey(id), { analysis })));
}

/** What a person does with an incident. The last one wins, and the timeline shows everybody. */
export async function act(id: string, action: IncidentAction, by: string, now: string): Promise<void> {
  const { Item } = await db().send(new GetCommand({ TableName: TABLE, Key: infoKey(id), ConsistentRead: true }));
  if (!Item) throw new NotFoundError(id);
  const incident = incidentOf(Item as Row);
  const ttl = expiry();
  const event = (more: Partial<IncidentEvent> = {}) => put(
    { ...eventKey({ id, at: now, event: action.action }), incident: id, at: now, kind: action.action, by, ...more, ttl },
    { ConditionExpression: 'attribute_not_exists(pk)' });
  const mark = (k: Known) => put({ pk: 'KNOWN', sk: `${k.target}#${k.kind}`, ...k, ttl });

  const writes: Write[] = [];
  if (action.action === 'take' || action.action === 'release') {
    // Month and start put the owner into the index next to the incident.
    writes.push(put({ ...infoKey(id), sk: 'people', owner: action.action === 'take' ? by : null, at: now, month: monthOf(incident.start), start: incident.start, ttl }), event());
  } else if (action.action === 'note') {
    writes.push(event({ text: action.text }));
  } else if (action.action === 'known') {
    const until = new Date(Math.min(Date.parse(action.until), Date.parse(now) + KNOWN_MAX_DAYS * DAY_MS)).toISOString();
    const targets = incident.targets.map((t) => t.key);
    writes.push(...targets.flatMap((target) => incident.kinds.map((kind) => mark({ target, kind, until, by }))), event({ until, targets, kinds: incident.kinds }));
  } else {
    writes.push(...marksOf(incident, await readKnown(), now).map((k) => mark({ ...k, until: now, by })), event());
  }
  for (let i = 0; i < writes.length; i += GROUP) await transact(writes.slice(i, i + GROUP));
}
