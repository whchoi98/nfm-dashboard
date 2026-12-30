// CloudWatch values of the archive stage (DynamoDB stream → transform Lambda → Firehose → S3).
// Server only; the browser imports the type.
import { CloudWatchClient, GetMetricDataCommand, type Dimension } from '@aws-sdk/client-cloudwatch';

const REGION = process.env.AWS_REGION ?? 'ap-northeast-2';
const WINDOW_MS = 15 * 60_000;
const KEEP_MS = 60_000;
const TIMEOUT_MS = 5_000;

export interface ArchiveMetrics {
  errors: number | null; iteratorAgeMs: number | null; incomingRecords: number | null; freshnessSeconds: number | null;
}

let client: CloudWatchClient | undefined;
function cw(): CloudWatchClient {
  return (client ??= new CloudWatchClient({ region: REGION }));
}

const LAMBDA: Dimension = { Name: 'FunctionName', Value: 'nfm-dashboard-archive-transform' };
const STREAM: Dimension = { Name: 'DeliveryStreamName', Value: 'nfm-dashboard-flow-archive' };

const METRICS = [
  { key: 'errors', namespace: 'AWS/Lambda', name: 'Errors', dimension: LAMBDA, stat: 'Sum' },
  { key: 'iteratorAgeMs', namespace: 'AWS/Lambda', name: 'IteratorAge', dimension: LAMBDA, stat: 'Maximum' },
  { key: 'incomingRecords', namespace: 'AWS/Firehose', name: 'IncomingRecords', dimension: STREAM, stat: 'Sum' },
  { key: 'freshnessSeconds', namespace: 'AWS/Firehose', name: 'DeliveryToS3.DataFreshness', dimension: STREAM,
    stat: 'Maximum' },
] as const;

const noValues = (): ArchiveMetrics =>
  ({ errors: null, iteratorAgeMs: null, incomingRecords: null, freshnessSeconds: null });

async function read(now: number): Promise<{ values: ArchiveMetrics; complete: boolean }> {
  const values = noValues();
  try {
    const res = await cw().send(new GetMetricDataCommand({
      StartTime: new Date(now - WINDOW_MS),
      EndTime: new Date(now),
      MetricDataQueries: METRICS.map((m, i) => ({ Id: `m${i}`, MetricStat: {
        Metric: { Namespace: m.namespace, MetricName: m.name, Dimensions: [m.dimension] },
        Period: 60, Stat: m.stat } })),
    }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) }); // a hanging call must not hold back the collection status
    let complete = true;
    METRICS.forEach((m, i) => {
      const result = res.MetricDataResults?.find((r) => r.Id === `m${i}`);
      // A query can fail on its own inside a successful response.
      if (!result || result.StatusCode === 'InternalError' || result.StatusCode === 'Forbidden') {
        console.error('[archive-metrics]', m.name, result?.StatusCode ?? 'missing');
        complete = false;
        return;
      }
      const points = result.Values ?? [];
      if (points.length === 0) return; // no data is not zero
      values[m.key] = m.stat === 'Sum' ? points.reduce((a, b) => a + b, 0) : Math.max(...points);
    });
    return { values, complete };
  } catch (e) {
    console.error('[archive-metrics]', e);
    return { values, complete: false };
  }
}

let kept: { at: number; values: Promise<ArchiveMetrics> } | undefined;

/** Last 15 minutes, reused for 60 s. Never throws: a failed read gives null values and is not kept. */
export function getArchiveMetrics(now = Date.now()): Promise<ArchiveMetrics> {
  if (kept && now >= kept.at && now - kept.at < KEEP_MS) return kept.values;
  const entry = { at: now, values: read(now).then(({ values, complete }) => {
    if (!complete && kept === entry) kept = undefined;
    return values;
  }) };
  kept = entry;
  return entry.values;
}
