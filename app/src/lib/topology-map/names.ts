// Kubernetes builds the random parts of a pod name from these characters only. They hold no
// vowel, so a word of a workload name ("-proxy", "-nginx") is not taken for such a part.
const RANDOM = '[bcdfghjklmnpqrstvwxz2456789]';
/** Also used in SQL (lib/report/sql.ts): no quotes, and nothing that Athena reads differently. */
export const WORKLOAD_SUFFIXES = [
  new RegExp(`-${RANDOM}{8,10}-${RANDOM}{5}$`), // ReplicaSet hash and pod suffix
  // CronJob: the scheduled minute since 1970. Without this every run would be a workload of its own.
  new RegExp(`-\\d{8}-${RANDOM}{5}$`),
  new RegExp(`-${RANDOM}{5}$`), // DaemonSet
  /-\d+$/, // StatefulSet ordinal
];

/** The workload of a pod: its name without what the controller added. One controller adds one of these. */
export function workloadName(podName: string): string {
  const suffix = WORKLOAD_SUFFIXES.find((s) => s.test(podName));
  return suffix ? podName.replace(suffix, '') : podName;
}
