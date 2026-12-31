// CloudWatch alarm states for the Alerts page (Phase 8 Task 1). Server-only.
// Mirrors the cw-metrics client pattern; scoped to this dashboard's alarms
// via the names that infra gives them: `nfm-dashboard-*` and, in the stack of the
// incidents, `nfm-incidents-*`.
import { CloudWatchClient, DescribeAlarmsCommand } from '@aws-sdk/client-cloudwatch';

const REGION = process.env.AWS_REGION ?? 'ap-northeast-2';
/** What CloudWatch is asked for; it takes one prefix only. */
const COMMON_PREFIX = 'nfm-';
const ALARM_PREFIXES = ['nfm-dashboard-', 'nfm-incidents-'];

let client: CloudWatchClient | undefined;
function cw(): CloudWatchClient {
  return (client ??= new CloudWatchClient({ region: REGION }));
}

export interface AlarmState {
  name: string;
  stateValue: 'OK' | 'ALARM' | 'INSUFFICIENT_DATA';
  stateReason?: string;
  metricName?: string;
  updatedAt?: string;
}

function toStateValue(v: string | undefined): AlarmState['stateValue'] {
  return v === 'OK' || v === 'ALARM' ? v : 'INSUFFICIENT_DATA';
}

/**
 * All CloudWatch alarms of the dashboard and of the incidents with their current state.
 * NEVER throws — any failure (missing IAM, region issues, throttling) gives
 * ok: false with the alarms read so far, so the alerts route can still serve
 * derived events and an ALARM from an earlier page is not lost.
 */
export async function readAlarms(): Promise<{ alarms: AlarmState[]; ok: boolean }> {
  const alarms: AlarmState[] = [];
  try {
    let nextToken: string | undefined;
    do {
      const res = await cw().send(
        new DescribeAlarmsCommand({ AlarmNamePrefix: COMMON_PREFIX, NextToken: nextToken }),
      );
      for (const a of res.MetricAlarms ?? []) {
        const name = a.AlarmName;
        if (!name || !ALARM_PREFIXES.some((p) => name.startsWith(p))) continue;
        alarms.push({
          name,
          stateValue: toStateValue(a.StateValue),
          stateReason: a.StateReason,
          metricName: a.MetricName,
          updatedAt: a.StateUpdatedTimestamp?.toISOString(),
        });
      }
      nextToken = res.NextToken;
    } while (nextToken);
    return { alarms, ok: true };
  } catch (e) {
    console.error('[cw-alarms] DescribeAlarms failed', e);
    return { alarms, ok: false };
  }
}
