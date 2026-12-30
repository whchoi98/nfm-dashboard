import { describe, expect, it } from 'vitest';
import { workloadName } from './names';

describe('workloadName', () => {
  it.each([
    ['api-7d9f8b6c5d-x2k4p', 'api'], // Deployment (ReplicaSet hash and pod suffix)
    ['node-agent-x2k4p', 'node-agent'], // DaemonSet
    ['db-0', 'db'], // StatefulSet
    ['cache-10', 'cache'],
  ['report-29967800-rvxkb', 'report'],
    ['web', 'web'],
    ['my-app-prod', 'my-app-prod'],
    ['edge-proxy', 'edge-proxy'], // five letters with a vowel are a word, not a suffix
    ['queue-2-7d9f8b6c5d-x2k4p', 'queue-2'], // only the part the controller added
  ])('%s is %s', (pod, workload) => {
    expect(workloadName(pod)).toBe(workload);
  });
});
