// How a card of the namespace map is named, on the map and in the figures of the chat.
import type { T } from '../i18n/translate';
import type { MapCard } from './build';

export const isOtherVpc = (card: Pick<MapCard, 'id'>) => card.id.startsWith('out:vpc:');

/** Workloads have names of their own; the fixed cards have a code (lib/topology-map/build.ts). */
export function cardName(t: T, card: Pick<MapCard, 'id' | 'box' | 'name'>): string {
  if (card.box.kind === 'namespace') return card.name;
  if (card.box.kind === 'nodes') return card.name || t('topology.map.azUnknown');
  // The end of the ID tells several other VPCs apart; the detail has all of it.
  if (isOtherVpc(card)) return t('topology.map.out.vpc', { id: card.name.slice(-4) });
  return t(`topology.map.out.${card.name}`);
}

export function boxName(t: T, box: MapCard['box']): string {
  if (box.kind !== 'namespace') return t(`topology.map.box.${box.kind}`);
  return box.name || t('topology.map.box.unknown');
}

/** With its namespace, or with the whole ID of another VPC, so that it can be found again. */
export function fullName(t: T, card: Pick<MapCard, 'id' | 'box' | 'name'>): string {
  if (card.box.kind === 'namespace') return `${card.box.name || boxName(t, card.box)}/${card.name}`;
  if (card.box.kind === 'nodes') return `${boxName(t, card.box)} ${cardName(t, card)}`;
  return isOtherVpc(card) ? card.name : cardName(t, card);
}
