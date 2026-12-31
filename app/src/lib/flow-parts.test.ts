// What a window reads when parts of it are already in memory (ADR-022), seen from the queries that DynamoDB gets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { TIME_RANGES, rangeToBuckets } from './analytics/filters';
import { getFlowsWindow, getFlowsWindowPair, isFlowsWindowCached, readAhead } from './ddb';
import { keptParts, resetFlowParts } from './flow-parts';

const ddbMock = mockClient(DynamoDBDocumentClient);
const prevMonitors = process.env.MONITORS;
/** The hours that the collector has marked as complete. */
let complete: (hour: string) => boolean;
let markers: 'answer' | 'fail';

const END = { a: { podName: 'api-1', podNamespace: 'shop' }, b: { podName: 'db-1', podNamespace: 'shop' } };
const PATH = [{ componentId: 'tgw-1', componentType: 'TransitGateway' }];
const row = (pk: string, whole: boolean) => {
  const [, bucket, monitor] = pk.split('#');
  return { edgeHash: 'e1', bucket, monitor, metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', value: 1, unit: 'Bytes',
    ...structuredClone(END), ...(whole ? { pk, sk: 'x', gsi1pk: 'y', ttl: 1, traversedConstructs: structuredClone(PATH) } : {}) };
};
const isoHour = (h: number) => new Date(Date.parse('2027-03-10T00:00:00Z') + h * 3_600_000).toISOString().replace('.000Z', 'Z');

beforeEach(() => {
  resetFlowParts();
  process.env.MONITORS = 'nfm-eks-demo=eks-demo';
  complete = () => true;
  markers = 'answer';
  ddbMock.reset();
  ddbMock.on(QueryCommand).callsFake((input) => {
    const pk = String(input.ExpressionAttributeValues[':pk']);
    if (pk !== 'HROLL#done') return { Items: [row(pk, !input.ProjectionExpression)] };
    if (markers === 'fail') throw new Error('throttled');
    return { Items: Array.from({ length: 24 * 60 }, (_, i) => isoHour(i - 24 * 30)).filter(complete).map((sk) => ({ sk })) };
  });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  if (prevMonitors === undefined) delete process.env.MONITORS;
  else process.env.MONITORS = prevMonitors;
});

/** The clock and the last finished collection; far enough apart for the memo of the collection. */
const at = (now: string, cycleTs: string) => {
  vi.setSystemTime(new Date(now));
  ddbMock.on(GetCommand).resolves({ Item: { cycleTs, stats: {} } });
};
/** The parts that `work` read from the table, in order. */
const readBy = async (work: () => Promise<unknown>): Promise<string[]> => {
  const before = ddbMock.commandCalls(QueryCommand).length;
  await work();
  return ddbMock.commandCalls(QueryCommand).slice(before)
    .map((c) => String(c.args[0].input.ExpressionAttributeValues?.[':pk']))
    .filter((pk) => pk !== 'HROLL#done').map((pk) => pk.split('#').slice(0, 2).join('#'));
};

describe('queries', () => {
  const hourQueries = () => ddbMock.commandCalls(QueryCommand).map((c) => c.args[0].input)
    .filter((i) => String(i.ExpressionAttributeValues?.[':pk']).startsWith('HFLOW#'));

  it('read an hour that is kept for good consistently: its mark can be readable before its last rows', async () => {
    at('2027-03-09T10:02:00Z', '2027-03-09T10:01:00Z');
    complete = (hour) => hour !== '2027-03-09T08:00:00Z';
    await getFlowsWindow(72);
    const consistent = Object.fromEntries(hourQueries().map((i) =>
      [String(i.ExpressionAttributeValues?.[':pk']).split('#')[1], i.ConsistentRead ?? false]));
    expect(consistent).toEqual({ '2027-03-09T08:00:00Z': false, '2027-03-09T07:00:00Z': true, '2027-03-09T06:00:00Z': true,
      '2027-03-09T05:00:00Z': true, '2027-03-09T04:00:00Z': true });
  });

  it('of long windows share four places, also when Next.js loads the module twice', async () => {
    at('2027-03-09T14:02:00Z', '2027-03-09T14:01:00Z');
    let inFlight = 0; let most = 0;
    ddbMock.on(QueryCommand).callsFake(async (input) => {
      if (input.ExpressionAttributeValues[':pk'] === 'HROLL#done') return { Items: [] };
      most = Math.max(most, ++inFlight);
      await Promise.resolve();
      inFlight--;
      return { Items: [] };
    });
    vi.resetModules();
    const copy = await import('./ddb');
    expect(copy.getFlowsWindow).not.toBe(getFlowsWindow);
    await Promise.all([getFlowsWindow(2016, { paths: false }), copy.getFlowsWindow(2016)]);
    expect(most).toBe(4);
  });
});

describe('5-minute parts', () => {
  it('are read once for all windows of a collection', async () => {
    at('2027-03-10T10:02:00Z', '2027-03-10T10:01:00Z');
    expect(await readBy(() => getFlowsWindow(12))).toHaveLength(12);
    expect(await readBy(() => getFlowsWindowPair(12))).toHaveLength(12); // only the hour before
    expect(await readBy(() => getFlowsWindow(12, { everyMonitor: true }))).toEqual([]);
  });

  it('are read once by windows that load at the same time', async () => {
    at('2027-03-10T11:02:00Z', '2027-03-10T11:01:00Z');
    expect(await readBy(() => Promise.all([getFlowsWindow(12), getFlowsWindowPair(12), getFlowsWindow(36)]))).toHaveLength(36);
  });

  it('after a new collection only those that a collection can still have changed are read again', async () => {
    at('2027-03-10T12:02:00Z', '2027-03-10T12:01:00Z');
    await getFlowsWindow(12);
    at('2027-03-10T12:07:00Z', '2027-03-10T12:06:00Z');
    expect((await readBy(() => getFlowsWindow(12))).sort()).toEqual(['FLOW#2027-03-10T11:55:00Z', 'FLOW#2027-03-10T12:00:00Z', 'FLOW#2027-03-10T12:05:00Z']);
    at('2027-03-10T12:12:00Z', '2027-03-10T12:11:00Z'); // 11:55 was read after its last possible collection
    expect((await readBy(() => getFlowsWindow(12))).sort()).toEqual(['FLOW#2027-03-10T12:00:00Z', 'FLOW#2027-03-10T12:05:00Z', 'FLOW#2027-03-10T12:10:00Z']);
  });

  it('the newest one is read again when somebody collects within its five minutes', async () => {
    at('2027-03-10T13:01:30Z', '2027-03-10T13:01:00Z');
    await getFlowsWindow(1);
    at('2027-03-10T13:03:30Z', '2027-03-10T13:03:00Z');
    expect(await readBy(() => getFlowsWindow(1))).toEqual(['FLOW#2027-03-10T13:00:00Z']);
  });

  it('a failed read is not kept', async () => {
    at('2027-03-10T14:02:00Z', '2027-03-10T14:01:00Z');
    let fail = true;
    ddbMock.on(QueryCommand).callsFake(() => {
      if (fail) { fail = false; throw new Error('boom'); }
      return { Items: [] };
    });
    await expect(getFlowsWindow(3)).rejects.toThrow('boom');
    expect(await readBy(() => getFlowsWindow(3))).toHaveLength(1);
  });

  it('are read again for another list of monitors', async () => {
    at('2027-03-10T15:02:00Z', '2027-03-10T15:01:00Z');
    await getFlowsWindow(3);
    process.env.MONITORS = 'nfm-eks-demo=eks-demo,nfm-vpc-all=';
    at('2027-03-10T15:07:00Z', '2027-03-10T15:06:00Z');
    expect(await readBy(() => getFlowsWindow(3))).toHaveLength(6);
  });
});

describe('hourly parts', () => {
  const hourly = (pks: string[]) => pks.filter((pk) => pk.startsWith('HFLOW#'));

  it('are not read again once the collector has marked them as complete', async () => {
    at('2027-03-10T10:02:00Z', '2027-03-10T10:01:00Z');
    expect(hourly(await readBy(() => getFlowsWindowPair(2016, { paths: false })))).toHaveLength(336);
    at('2027-03-10T10:07:00Z', '2027-03-10T10:06:00Z');
    expect(await readBy(() => getFlowsWindowPair(2016, { paths: false }))).toEqual([]);
    at('2027-03-10T11:07:00Z', '2027-03-10T11:06:00Z');
    expect(await readBy(() => getFlowsWindowPair(2016, { paths: false }))).toEqual(['HFLOW#2027-03-10T09:00:00Z']);
  });

  it('are read with every collection until then, because rows can still be missing', async () => {
    complete = (hour) => hour !== '2027-03-10T07:00:00Z';
    at('2027-03-10T12:02:00Z', '2027-03-10T12:01:00Z');
    await getFlowsWindowPair(48, { paths: false });
    at('2027-03-10T12:07:00Z', '2027-03-10T12:06:00Z');
    expect(await readBy(() => getFlowsWindowPair(48, { paths: false }))).toEqual(['HFLOW#2027-03-10T07:00:00Z']);
    complete = () => true;
    at('2027-03-10T12:12:00Z', '2027-03-10T12:11:00Z'); // read before the mark, so once more
    expect(await readBy(() => getFlowsWindowPair(48, { paths: false }))).toEqual(['HFLOW#2027-03-10T07:00:00Z']);
    at('2027-03-10T12:17:00Z', '2027-03-10T12:16:00Z');
    expect(await readBy(() => getFlowsWindowPair(48, { paths: false }))).toEqual([]);
  });

  it('without the marks the window still answers, and nothing counts as complete', async () => {
    markers = 'fail';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    at('2027-03-10T14:02:00Z', '2027-03-10T14:01:00Z');
    expect((await getFlowsWindowPair(48, { paths: false })).current).toHaveLength(4);
    at('2027-03-10T14:07:00Z', '2027-03-10T14:06:00Z');
    expect(await readBy(() => getFlowsWindowPair(48, { paths: false }))).toHaveLength(8);
  });

  it('read with the path they serve a window without it, never the other way round', async () => {
    at('2027-03-10T16:02:00Z', '2027-03-10T16:01:00Z');
    await getFlowsWindow(48, { paths: false });
    expect(hourly(await readBy(() => getFlowsWindow(48)))).toHaveLength(3);
    expect((await getFlowsWindow(48)).every((f) => f.traversedConstructs?.length === 1)).toBe(true);
    at('2027-03-10T16:07:00Z', '2027-03-10T16:06:00Z');
    expect(hourly(await readBy(() => getFlowsWindow(48, { paths: false })))).toEqual([]);
  });

  it('a short window does not wait behind the queue of a long one', async () => {
    at('2027-03-10T18:02:00Z', '2027-03-10T18:01:00Z');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let first = 4; // the four places of the long windows hang; everything behind them waits
    ddbMock.on(QueryCommand).callsFake(async (input) => {
      const pk = String(input.ExpressionAttributeValues[':pk']);
      if (pk === 'HROLL#done') return { Items: [] };
      if (first-- > 0) await gate;
      return { Items: [row(pk, true)] };
    });
    const day = getFlowsWindow(288);
    await vi.advanceTimersByTimeAsync(0);
    expect(await getFlowsWindow(12)).toHaveLength(12);
    release();
    await day;
  });
});

describe('kept rows', () => {
  it('have the fields of a flow and nothing of the keys of the table', async () => {
    at('2027-03-11T10:02:00Z', '2027-03-11T10:01:00Z');
    const [flow] = await getFlowsWindow(1);
    expect(JSON.parse(JSON.stringify(flow))).toEqual({ edgeHash: 'e1', bucket: '2027-03-11T10:00:00Z', monitor: 'nfm-eks-demo',
      metric: 'DATA_TRANSFERRED', category: 'INTER_AZ', value: 1, unit: 'Bytes', ...END, traversedConstructs: PATH });
  });

  it('share equal ends and paths, which are most of the memory', async () => {
    at('2027-03-11T11:02:00Z', '2027-03-11T11:01:00Z');
    const [x, y] = await getFlowsWindow(2);
    expect(x.bucket).not.toBe(y.bucket);
    expect(x.a).toBe(y.a);
    expect(x.b).toBe(y.b);
    expect(x.traversedConstructs).toBe(y.traversedConstructs);
  });

  it('are dropped when no window can ask for them any more', async () => {
    at('2027-03-11T12:02:00Z', '2027-03-11T12:01:00Z');
    await getFlowsWindow(36);
    await getFlowsWindowPair(48, { paths: false });
    expect(keptParts()).toBe(44);
    at('2027-03-11T20:02:00Z', '2027-03-11T20:01:00Z');
    await getFlowsWindow(1);
    expect(keptParts()).toBe(9); // the hours stay for two weeks
    at('2027-03-26T20:02:00Z', '2027-03-26T20:01:00Z');
    await getFlowsWindow(1);
    expect(keptParts()).toBe(1);
  });
});

describe('isFlowsWindowCached', () => {
  it('is true when all parts of the window are in memory, although nobody asked for this window', async () => {
    at('2027-03-13T10:02:00Z', '2027-03-13T10:01:00Z');
    expect(await isFlowsWindowCached(12)).toBe(false);
    await getFlowsWindow(36);
    expect(await isFlowsWindowCached(12)).toBe(true);
    at('2027-03-13T10:07:00Z', '2027-03-13T10:06:00Z'); // the newest parts are read again
    expect(await readBy(() => isFlowsWindowCached(12))).toEqual([]);
    expect(await isFlowsWindowCached(12)).toBe(false);
  });
});

describe('readAhead', () => {
  it('leaves nothing to read for any range of the pages', async () => {
    at('2027-03-12T10:02:00Z', '2027-03-12T10:01:00Z');
    await readAhead();
    for (const range of TIME_RANGES) {
      const n = rangeToBuckets(range);
      expect(await readBy(async () => {
        await getFlowsWindow(n); await getFlowsWindow(n, { paths: false });
        await getFlowsWindowPair(n, { paths: false });
      }), range).toEqual([]);
    }
  });

  it('reads one part after the other, the newest first', async () => {
    at('2027-03-12T12:02:00Z', '2027-03-12T12:01:00Z');
    let inFlight = 0; let most = 0;
    ddbMock.on(QueryCommand).callsFake(async (input) => {
      const pk = String(input.ExpressionAttributeValues[':pk']);
      if (pk === 'HROLL#done') return { Items: [] };
      most = Math.max(most, ++inFlight);
      await Promise.resolve();
      inFlight--;
      return { Items: [] };
    });
    const read = await readBy(readAhead);
    expect(most).toBe(1);
    expect(read.slice(0, 2)).toEqual(['FLOW#2027-03-12T12:00:00Z', 'FLOW#2027-03-12T11:55:00Z']);
    expect(read).toHaveLength(72 + 336);
  });

  it('does nothing twice for the same collection, and little after the next one', async () => {
    at('2027-03-12T14:02:00Z', '2027-03-12T14:01:00Z');
    await readAhead();
    expect(await readBy(readAhead)).toEqual([]);
    at('2027-03-12T14:07:00Z', '2027-03-12T14:06:00Z');
    expect(await readBy(readAhead)).toHaveLength(3);
  });

  it('goes on where it stopped after an error', async () => {
    at('2027-03-12T16:02:00Z', '2027-03-12T16:01:00Z');
    let left = 10;
    ddbMock.on(QueryCommand).callsFake((input) => {
      const pk = String(input.ExpressionAttributeValues[':pk']);
      if (pk === 'HROLL#done') return { Items: [] };
      if (left-- === 0) throw new Error('throttled');
      return { Items: [] };
    });
    await expect(readAhead()).rejects.toThrow('throttled');
    expect(await readBy(readAhead)).toHaveLength(72 + 336 - 10);
  });
});
