// "Needs attention now" as /api/attention answers it, for every route that lists or counts it. Server only.
import { DEFAULT_SIGMA } from './analytics/anomalies';
import { attentionItems, type AttentionItem } from './analytics/attention';
import { lackingMonitors, notComparable } from './analytics/comparison';
import { comparable, positiveParam } from './analytics/filters';
import { DEFAULT_RETRANS_RATE, DEFAULT_TIMEOUT_RATE } from './analytics/reliability';
import { cachedLens, getFlowsWindowPair } from './ddb';
import { parseMonitorsEnv } from './monitors';

/** The last hour against the hour before: "now" does not follow the page's range. */
const BUCKETS = 12;

export interface AttentionPayload {
  /** Of all clusters; each item says its own in `clusters`. */
  items: AttentionItem[];
  /** The last hour holds data at all. */
  observed: boolean;
  /** Both hours are complete enough for spikes, composite and missing signals. */
  compared: boolean;
  /** The clusters for which that does not hold although the others are compared. */
  notCompared: string[];
  /** The clusters whose monitors reported anything in the last hour. */
  observedIn: string[];
}

/** With the thresholds of the request: ?retrans=, ?timeout= and ?sigma=. */
export function attentionNow(req: Request): Promise<AttentionPayload> {
  const url = new URL(req.url);
  const opts = {
    retransThreshold: positiveParam(url, 'retrans', DEFAULT_RETRANS_RATE),
    timeoutThreshold: positiveParam(url, 'timeout', DEFAULT_TIMEOUT_RATE),
    sigma: positiveParam(url, 'sigma', DEFAULT_SIGMA),
  };
  // The thresholds alone, so that all these routes share one answer.
  return cachedLens(`attention?${Object.values(opts).join('|')}`, async () => {
    const { current, prior } = await getFlowsWindowPair(BUCKETS);
    const pair = { current, prior };
    const compared = comparable(pair, BUCKETS);
    const clusters = parseMonitorsEnv(process.env.MONITORS);
    return {
      items: attentionItems(current, compared ? prior : [],
        { ...opts, skip: notComparable(pair, BUCKETS), clusterOf: (monitor) => clusters[monitor] }),
      observed: current.length > 0,
      compared,
      observedIn: [...new Set(current.flatMap((f) => clusters[f.monitor] ?? []))].sort(),
      notCompared: compared ? lackingMonitors(pair, BUCKETS).flatMap((m) => clusters[m] ?? []).sort() : [],
    };
  });
}
