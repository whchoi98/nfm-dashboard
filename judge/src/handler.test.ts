import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CloudWatchClient, ListMetricsCommand } from '@aws-sdk/client-cloudwatch';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { build } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import manifest from '../package.json';

const TOPIC = 'arn:aws:sns:ap-northeast-2:000000000000:nfm-incidents';
const NOW = Date.parse('2026-12-31T05:00:30Z');
const db = mockClient(DynamoDBDocumentClient);
const cloudwatch = mockClient(CloudWatchClient);
const sns = mockClient(SNSClient);

const start = async (sending: string | undefined) => {
  vi.resetModules();
  vi.stubEnv('TOPIC_ARN', TOPIC);
  vi.stubEnv('SENDING', sending);
  vi.stubEnv('APP_URL', 'https://nfm.example.com');
  vi.stubEnv('MONITORS', 'nfm-eks-one=one,nfm-vpc-all=');
  return (await import('./handler')).handler;
};
let lines: string[];
beforeEach(() => {
  for (const m of [db, cloudwatch, sns]) m.reset();
  db.on(QueryCommand).resolves({ Items: [] });
  db.on(TransactWriteCommand).resolves({});
  db.on(GetCommand).resolves({ Item: { pk: 'STATE', sk: 'judge', rev: 3, sendingSince: '2026-12-31T00:00:00Z', outbox: [{ kind: 'more', at: '2026-12-31T04:59:30Z' }] } });
  cloudwatch.on(ListMetricsCommand).resolves({ Metrics: [] });
  sns.on(PublishCommand).resolves({ MessageId: '1' });
  lines = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((line) => { lines.push(String(line)); return true; });
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('handler', () => {
  it('publishes a waiting message to the topic, for mail and for a chat', async () => {
    await (await start('on'))();
    const [{ args }, ...more] = sns.commandCalls(PublishCommand);
    const [{ input }, options] = args as [PublishCommand, unknown?];
    expect(more).toEqual([]);
    expect(options).toMatchObject({ abortSignal: expect.any(AbortSignal) });
    expect(input).toMatchObject({ TopicArn: TOPIC, MessageStructure: 'json', Subject: expect.stringContaining('[NFM') });
    const body = JSON.parse(input.Message!);
    expect(Object.keys(body)).toEqual(['default', 'email', 'https']);
    expect(body.default).toContain('https://nfm.example.com/incidents');
  });

  it('writes the metrics as a line of their own', async () => {
    await (await start('on'))();
    const line = lines.find((l) => l.includes('_aws'))!;
    expect(line.endsWith('\n')).toBe(true);
    expect(JSON.parse(line)).toMatchObject({ MinutesSinceCompleteCollection: 120, MinutesOldestWaitingMessage: 0 });
  });

  it.each([undefined, '', 'off', 'true'])('sends nothing unless SENDING is "on" (%s)', async (value) => {
    await (await start(value))();
    expect(sns.calls()).toHaveLength(0);
  });
});

it('the built file needs nothing but Node and the AWS SDK of the Lambda', async () => {
  // The same options as the script `build`.
  expect(manifest.scripts.build).toContain('--platform=node --target=node22 --format=esm --outfile=dist/handler.mjs --external:@aws-sdk/*');
  const { metafile } = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)), entryPoints: ['src/handler.ts'], bundle: true, platform: 'node', target: 'node22',
    format: 'esm', external: ['@aws-sdk/*'], write: false, metafile: true, outfile: 'dist/handler.mjs', logLevel: 'silent',
  });
  const imports = Object.values(metafile.outputs)[0].imports.map((i) => i.path);
  expect(imports.length).toBeGreaterThan(0);
  expect(imports.filter((i) => !i.startsWith('node:') && !i.startsWith('@aws-sdk/') && !builtinModules.includes(i))).toEqual([]);
  // The rules come from the app, its pages and React do not.
  expect(Object.keys(metafile.inputs).filter((i) => i.includes('node_modules') || i.endsWith('.tsx'))).toEqual([]);
});
