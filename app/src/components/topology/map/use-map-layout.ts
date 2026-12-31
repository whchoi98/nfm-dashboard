'use client';
// Keeps every card at its place while the page is open. A poll can bring fewer or more cards:
// gone ones stay and say so, new ones wait until the visitor accepts them.
import { useCallback, useMemo, useState } from 'react';
import type { MapCard, TopologyMap } from '@/lib/topology-map/build';
import { layoutMap } from '@/lib/topology-map/layout';
import type { MapLayout } from './TopologyMapView';

interface Placed {
  key: string;
  layout: MapLayout;
  /** The placed cards as they were last seen. */
  cards: Map<string, MapCard>;
  /** Old ID to new ID of the cards that took over a place. */
  renamed: Map<string, string>;
  /** The answer that this came from. */
  map: TopologyMap;
}

function placeAll(map: TopologyMap, key: string, renamed = new Map<string, string>()): Placed {
  return { key, map, renamed, layout: layoutMap(map.cards), cards: new Map(map.cards.map((c) => [c.id, c])) };
}

const sameBox = (a: MapCard, b: MapCard) => a.box.kind === b.box.kind && a.box.name === b.box.name;
const sameName = (a: MapCard, b: MapCard) => a.name === b.name;
function sharesMember(a: MapCard, b: MapCard) {
  const members = new Set(a.members.map((m) => m.name));
  return b.members.some((m) => members.has(m.name));
}

/**
 * The next answer at the places of the last one. Names are learned from the flows of the window, so
 * a card can come back under another ID: its cluster became known, or the service name of its pods.
 * Such a card takes over the place, or it would be both gone and new.
 */
function follow(last: Placed, map: TopologyMap): Placed {
  const now = new Map(map.cards.map((c) => [c.id, c]));
  const gone = new Set([...last.cards.values()].filter((c) => !now.has(c.id)));
  const fresh = new Set(map.cards.filter((c) => !last.cards.has(c.id)));
  const heirs = new Map<string, string>();
  for (const isSame of [sameName, sharesMember]) {
    for (const card of fresh) {
      const old = [...gone].find((g) => sameBox(g, card) && isSame(g, card));
      if (!old) continue;
      heirs.set(old.id, card.id);
      gone.delete(old);
      fresh.delete(card);
    }
  }
  const idNow = (id: string) => heirs.get(id) ?? id;
  const cards = new Map([...last.cards].map(([id, card]) => [idNow(id), now.get(idNow(id)) ?? card]));
  if (heirs.size === 0) return { ...last, map, cards };
  return {
    ...last, map, cards,
    layout: { ...last.layout, cards: new Map([...last.layout.cards].map(([id, rect]) => [idNow(id), rect])) },
    renamed: new Map([...[...last.renamed].map(([from, to]) => [from, idNow(to)] as const), ...heirs]),
  };
}

const EMPTY = { bytes: 0, retransmissions: 0, timeouts: 0 };

/** `resetKey`: period and filters. A new one places everything anew. */
export function useMapLayout(map: TopologyMap | null, resetKey: string): {
  layout: MapLayout | null;
  /** The placed cards with their current values, and the links between them. */
  shown: TopologyMap | null;
  gone: Set<string>;
  /** IDs of the cards that have no place yet. */
  fresh: string[];
  /** Places everything anew, with the new cards and without the gone ones. */
  accept: () => void;
  /** The current ID of a card that was selected under an earlier one. */
  idNow: (id: string) => string;
} {
  const [held, setHeld] = useState<Placed | null>(null);
  let placed = held?.key === resetKey ? held : null;
  if (map && placed?.map !== map) {
    placed = placed ? follow(placed, map) : placeAll(map, resetKey);
    setHeld(placed);
  }
  const current = map ? placed : null;

  const view = useMemo(() => {
    if (!current) return { layout: null, shown: null, gone: new Set<string>(), fresh: [] };
    const { map: latest, layout, cards } = current;
    const now = new Set(latest.cards.map((c) => c.id));
    return {
      layout,
      shown: {
        ...latest,
        cards: [...cards.values()].map((c) => (now.has(c.id) ? c
          : { ...c, members: [], memberCount: 0, metrics: EMPTY, inside: EMPTY })),
        links: latest.links.filter((l) => cards.has(l.a) && cards.has(l.b)),
      },
      gone: new Set([...cards.keys()].filter((id) => !now.has(id))),
      fresh: latest.cards.filter((c) => !cards.has(c.id)).map((c) => c.id),
    };
  }, [current]);

  const accept = useCallback(() => setHeld((h) => h && placeAll(h.map, h.key, h.renamed)), []);
  const idNow = useCallback(
    (id: string) => (current?.cards.has(id) ? id : current?.renamed.get(id) ?? id), [current]);
  return { ...view, accept, idNow };
}
