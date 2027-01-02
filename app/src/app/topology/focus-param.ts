import { splitCluster } from '@/lib/cluster-name';
import type { MapCard, MapMember, TopologyMap } from '@/lib/topology-map/build';
import { workloadName } from '@/lib/topology-map/names';

/** The ID of a workload's card starts with its cluster, which is empty when it is not known. */
const CLUSTER = /^ns:([^/]*)\//i;
export const withoutCluster = (name: string) => name.replace(CLUSTER, '');

/** By its own name or, for an address, by its instance. `name` is in lower case. */
export const isMember = (m: MapMember, name: string) => m.name.toLowerCase() === name || m.instance?.toLowerCase() === name;

interface Search {
  partial?: boolean;
  /** The name on the screen, where it is not the stored one. */
  label?: (card: MapCard) => string;
}

/**
 * The cards that `?focus=` or the search means: `namespace/service` with or without `@cluster`, a pod,
 * an instance ID, an address, a card name or the ID of a card. The same name can stand in several clusters or
 * namespaces; the card with the most traffic comes first.
 * Only the search takes a part of a name (`partial`): a link to one service must not open another.
 */
export function findCards(map: TopologyMap, query: string, { partial = false, label = (c) => c.name }: Search = {}): MapCard[] {
  const asked = query.trim().toLowerCase();
  if (!asked) return [];
  const byId = map.cards.filter((c) => c.id.toLowerCase() === asked);
  if (byId.length) return byId;
  // The cluster of a workload can be known in one window and not in another, which changes its ID.
  const named = splitCluster(withoutCluster(asked));
  const cluster = asked.match(CLUSTER)?.[1] || named.cluster;
  const q = named.name;
  const slash = q.indexOf('/');
  const namespace = slash < 0 ? null : q.slice(0, slash);
  const name = q.slice(slash + 1);
  const workload = workloadName(name);
  const isIn = (c: MapCard) => (namespace === null || (c.box.kind === 'namespace' && c.box.name?.toLowerCase() === namespace));

  const tests: ((c: MapCard) => boolean)[] = [
    (c) => isIn(c) && (c.name.toLowerCase() === name || label(c).toLowerCase() === name),
    (c) => isIn(c) && c.members.some((m) => isMember(m, name)),
    // The members of a card end at 50, so a pod may be missing there.
    (c) => isIn(c) && c.box.kind === 'namespace' && c.name.toLowerCase() === workload,
  ];
  if (partial) {
    tests.push(
      (c) => `${c.box.name ?? ''}/${c.name}`.toLowerCase().includes(q) || label(c).toLowerCase().includes(q),
      (c) => c.members.some((m) => m.name.toLowerCase().includes(q)),
    );
  }
  const inCluster = map.cards.filter((c) => !cluster || !c.box.cluster || c.box.cluster.toLowerCase() === cluster);
  for (const test of tests) {
    const cards = inCluster.filter(test);
    if (cards.length) return cards.sort((a, b) => b.metrics.bytes - a.metrics.bytes);
  }
  return [];
}

/** The one the map opens; null when there is none. */
export const findCard = (map: TopologyMap, query: string, search?: Search): MapCard | null =>
  findCards(map, query, search)[0] ?? null;
