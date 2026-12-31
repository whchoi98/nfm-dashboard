// The Lambda `nfm-incidents-judge` (stack NfmDash-Incidents, ADR-021), started every minute.
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { getHealthIndicators } from '../../app/src/lib/cw-metrics';
import { getCollectionHistory, queryFlowsByBucket } from '../../app/src/lib/ddb';
import { analyze } from '../../app/src/lib/incidents/analysis';
import * as store from '../../app/src/lib/incidents/store';
import { snsPayload } from '../../app/src/lib/incidents/text';
import { parseMonitorsEnv } from '../../app/src/lib/monitors';
import { look, run } from './run';

const clusters = parseMonitorsEnv(process.env.MONITORS);
// Without `throwOnRequestTimeout` a request that is not answered is only warned about and goes on.
const sns = new SNSClient({ maxAttempts: 2, requestHandler: { connectionTimeout: 2_000, requestTimeout: 5_000, throwOnRequestTimeout: true } });

export const handler = async (): Promise<void> => {
  const clusterOf = (monitor: string) => clusters[monitor] ?? null;
  await run({
    now: Date.now,
    sending: process.env.SENDING === 'on',
    appUrl: process.env.APP_URL ?? '',
    clusterOf,
    store,
    history: getCollectionHistory,
    look: (cycleTs) => look(cycleTs, queryFlowsByBucket, clusterOf),
    health: () => getHealthIndicators(),
    analyze,
    publish: async (message, abortSignal) => {
      await sns.send(new PublishCommand({ TopicArn: process.env.TOPIC_ARN, Subject: message.subject, MessageStructure: 'json', Message: snsPayload(message) }), { abortSignal });
    },
    write: (line) => { process.stdout.write(`${line}\n`); },
  });
};
