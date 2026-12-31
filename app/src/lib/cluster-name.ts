// The name of a pod or service together with its cluster: `<namespace>/<name>@<cluster>`. Neither
// Kubernetes nor EKS allows an @ in a name, so it can be taken apart again. Client-safe.
const MARK = '@';

export const withCluster = (name: string, cluster?: string | null): string => (cluster ? `${name}${MARK}${cluster}` : name);

export function splitCluster(label: string): { name: string; cluster: string | null } {
  const at = label.lastIndexOf(MARK);
  return at < 0 ? { name: label, cluster: null } : { name: label.slice(0, at), cluster: label.slice(at + 1) };
}

/** A name or a pair of names without the cluster that the page is about anyway. */
export const withoutCluster = (label: string, cluster: string): string =>
  label.split(' ').map((word) => (word.endsWith(`${MARK}${cluster}`) ? splitCluster(word).name : word)).join(' ');
