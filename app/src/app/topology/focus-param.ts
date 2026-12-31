import type { MapCard, TopologyMap } from '@/lib/topology-map/build';
import { workloadName } from '@/lib/topology-map/names';

/**
 * The card that `?focus=` or the search means: `namespace/service`, a pod, an instance ID, an
 * address or a card name. Of several cards the one with the most traffic, null when there is none.
 * Only the search takes a part of a name (`partial`): a link to one service must not open another.
 */
export function findCard(
  map: TopologyMap,
  query: string,
  { partial = false, label = (c) => c.name }: {
    partial?: boolean;
    /** The name on the screen, where it is not the stored one. */
    label?: (card: MapCard) => string;
  } = {},
): MapCard | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const slash = q.indexOf('/');
  const namespace = slash < 0 ? null : q.slice(0, slash);
  const name = q.slice(slash + 1);
  const workload = workloadName(name);
  const isIn = (c: MapCard) =>
    namespace === null || (c.box.kind === 'namespace' && c.box.name?.toLowerCase() === namespace);

  const tests: ((c: MapCard) => boolean)[] = [
    (c) => isIn(c) && (c.name.toLowerCase() === name || label(c).toLowerCase() === name),
    (c) => isIn(c) && c.members.some((m) => m.name.toLowerCase() === name),
    // The members of a card end at 50, so a pod may be missing there.
    (c) => isIn(c) && c.box.kind === 'namespace' && c.name.toLowerCase() === workload,
  ];
  if (partial) {
    tests.push(
      (c) => `${c.box.name ?? ''}/${c.name}`.toLowerCase().includes(q) || label(c).toLowerCase().includes(q),
      (c) => c.members.some((m) => m.name.toLowerCase().includes(q)),
    );
  }
  const cards = [...map.cards].sort((a, b) => b.metrics.bytes - a.metrics.bytes);
  for (const test of tests) {
    const card = cards.find(test);
    if (card) return card;
  }
  return null;
}
