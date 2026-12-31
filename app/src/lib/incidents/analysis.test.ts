import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyze, figuresPrompt, foreignNumbers } from './analysis';
import type { Incident } from './types';

const bedrock = mockClient(BedrockRuntimeClient);
const usage = { inputTokens: 900, outputTokens: 200, totalTokens: 1100 };
const answers = (text: string) => bedrock.on(ConverseCommand).resolves({ output: { message: { role: 'assistant', content: [{ text }] } }, usage } as never);
let log: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  bedrock.reset();
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const sums = (retrans: number, timeouts: number, bytes: number, buckets: number) => ({ retrans, timeouts, bytes, buckets });
const incident = (more: Partial<Incident> = {}): Incident => ({
  id: 'i1', scope: 'flows', state: 'active', outcome: null, start: '2026-12-31T04:05:00Z', last: '2026-12-31T04:20:00Z', endedAt: null,
  targets: [], kinds: ['retrans'], toldKinds: ['retrans'], peaks: {}, restarts: 0, nth: 3, noTraffic: false, clusters: ['shop-01'], vpcs: ['vpc-0a1b'],
  told: true, messageAt: null, sentAt: null, held: null, analysis: null,
  figures: {
    at: '2026-12-31T04:20:00Z',
    targets: [{ key: 'service:shop/cart', name: 'shop/cart', rates: { retrans: { value: 62.89, bar: 10 } }, now: sums(28, 0, 445_200_000, 7), before: sums(1, 0, 450_000_000, 1) }],
    connections: [{
      a: { name: 'shop/cart', pod: 'cart-7k2m', az: 'ap-northeast-2a', node: 'i-0aaa', vpc: 'vpc-0a1b' }, b: { name: '203.0.113.9', pod: null, az: null, node: null, vpc: null },
      port: 6379, category: 'INTER_AZ', cluster: 'shop-01', retrans: 28, timeouts: 0, bytes: 100_000_000,
    }],
    nodes: [{ place: 'i-0aaa', connections: 14, withEvents: 2, events: 5, bytes: 3_200_000_000 }],
    azs: [{ place: 'ap-northeast-2a, ap-northeast-2c', connections: 40, withEvents: 0, events: 0, bytes: 9_000_000_000 }],
  },
  ...more,
});

describe('figuresPrompt', () => {
  it('has every figure as the dashboard writes it', () => {
    expect(figuresPrompt(incident())).toBe(`Problem: Retransmissions
Started 2026-12-31 13:05 in Korean time. Number 3 in the last 7 days for these targets.
Cluster: shop-01. VPC: vpc-0a1b.

Targets:
- shop/cart: Retransmissions 62.9/GB, threshold 10/GB. Last hour: 28 retransmissions, 0 timeouts, 445.2 MB, events in 7 of 12 five-minute intervals. Hour before: 1 retransmissions, 0 timeouts, 450 MB, events in 1 of 12 five-minute intervals.

Connections of these targets with the most events in the last hour:
- shop/cart (Pod cart-7k2m, node i-0aaa, ap-northeast-2a, vpc-0a1b) and 203.0.113.9, port 6379, Between AZs: 28 retransmissions, 0 timeouts, 100 MB.

Other connections of the same nodes in the last hour:
- node i-0aaa: 14 connections, 2 of them with 5 events, 3.2 GB.

Other connections in the same AZs in the last hour:
- ap-northeast-2a, ap-northeast-2c: 40 connections, 0 of them with 0 events, 9 GB.`);
  });

  it('says what it does not have', () => {
    const i = incident({ nth: 1, clusters: [], vpcs: [], kinds: ['missing'], toldKinds: ['missing'] });
    i.figures = { ...i.figures!, targets: [{ ...i.figures!.targets[0], rates: {}, before: null }], connections: [], nodes: [], azs: [] };
    const text = figuresPrompt(i);
    expect(text).toContain('Problem: Missing service');
    expect(text).toContain('The first in the last 7 days');
    expect(text).toContain('Hour before: not known.');
    expect(text).toContain('Connections of these targets with the most events in the last hour:\n- none');
    expect(text).not.toContain('Other connections');
    expect(text).not.toContain('Cluster');
  });

  it('leaves out a port that is not known', () => {
    const i = incident();
    i.figures!.connections[0].port = null;
    expect(figuresPrompt(i)).toContain('and 203.0.113.9, Between AZs: 28 retransmissions');
  });
});

describe('analyze', () => {
  const signal = () => new AbortController().signal;

  it('explains the figures in both languages, without tools, and logs what it cost', async () => {
    answers('<ko>재전송이 노드 i-0aaa에 있습니다. </ko>\n<en>\nThe retransmissions are on node i-0aaa.</en>');
    expect(await analyze(incident(), signal())).toEqual({ ko: '재전송이 노드 i-0aaa에 있습니다.', en: 'The retransmissions are on node i-0aaa.' });
    const { input } = bedrock.commandCalls(ConverseCommand)[0].args[0];
    expect(input.toolConfig).toBeUndefined();
    expect(input.additionalModelRequestFields).toEqual({ output_config: { effort: 'low' } });
    expect(input.inferenceConfig).not.toHaveProperty('temperature');
    expect(input.messages).toEqual([{ role: 'user', content: [{ text: figuresPrompt(incident()) }] }]);
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ event: 'ai_usage', source: 'incident', calls: 1, input: 900, output: 200 });
    // Neither the figures nor the answer are in the log.
    expect(JSON.stringify(log.mock.calls)).not.toContain('i-0aaa');
  });

  it('gives the model the words of the Korean pages for what the figures say in English', async () => {
    answers('<ko>하나</ko><en>one</en>');
    await analyze(incident(), signal());
    const [{ text }] = bedrock.commandCalls(ConverseCommand)[0].args[0].input.system as { text: string }[];
    for (const words of ['Retransmissions = 재전송', 'Timeouts = 타임아웃', 'Spike = 급증', 'Missing service = 사라진 서비스', 'Unclassified = 미분류', 'Between AZs = AZ 간', 'node = 노드', 'port = 포트']) {
      expect(text).toContain(words);
    }
  });

  it.each([
    ['no marks', 'The retransmissions are on one node.'], ['one language', '<ko>하나</ko>'], ['cut off', '<ko>하나</ko><en>one'],
    ['empty', '<ko> </ko><en>one</en>'], ['nothing', ''],
  ])('takes nothing else for an analysis: %s', async (_, text) => {
    answers(text);
    expect(await analyze(incident(), signal())).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('ends with the time that the run has for it', async () => {
    answers('<ko>하나</ko><en>one</en>');
    const own = signal();
    await analyze(incident(), own);
    expect((bedrock.commandCalls(ConverseCommand)[0].args as unknown[])[1]).toEqual({ abortSignal: own });
  });

  it('asks nothing without figures', async () => {
    expect(await analyze(incident({ figures: null }), signal())).toBeNull();
    expect(bedrock.commandCalls(ConverseCommand)).toHaveLength(0);
  });

  it('is no reason to fail', async () => {
    bedrock.on(ConverseCommand).rejects(new Error('throttled'));
    expect(await analyze(incident(), signal())).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('foreignNumbers', () => {
  it('finds the numbers of an answer that the figures do not have', () => {
    const prompt = 'Last hour: 1,234 retransmissions, 62.9/GB, threshold 10/GB, port 6379, i-0aaa1';
    expect(foreignNumbers('재전송 1,234건, 1GB당 62.9건, 기준 10건, 포트 6379', prompt)).toEqual([]);
    expect(foreignNumbers('1234 of them', prompt)).toEqual([]);
    expect(foreignNumbers('재전송 63건, 30% 증가', prompt)).toEqual(['63', '30']);
  });

  it('does not take parts of a name for a number', () => {
    expect(foreignNumbers('node i-0abc12, ap-northeast-2a, cart-7k2m, 203.0.113.9', 'x')).toEqual([]);
  });
});
