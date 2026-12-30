// The fixed places of the map: the same cards always give the same coordinates, on the server and
// in the browser, so nothing is measured in the DOM. reactflow only draws what is computed here.
import type { MapCard } from './build';

export interface Rect { x: number; y: number; w: number; h: number }
export interface PlacedBox extends Rect {
  kind: MapCard['box']['kind'];
  name: string | null;
  cluster: string | null;
}

export const CARD_W = 132;
/** Two name lines of 13px and one line of 12px; one height for every card. */
export const CARD_H = 52;

const PAD = 8;
/** The title of a box, above its first card. */
export const TITLE_H = 22;
const ROW_GAP = 8;
const BOX_GAP = 10;
const BOX_W = CARD_W + 2 * PAD;
const COLUMN_GAP = 12;
/** Between the outside, namespace and node areas, where most lines run: room for a value on a line. */
const AREA_GAP = 54;
/** A namespace box with more cards than this has two columns of cards. */
const ONE_COLUMN_MAX = 4;
/** With more cards than this in namespaces the middle area has three columns. */
const TWO_COLUMNS_MAX = 12;
const TEXT_W = CARD_W - 16;
const ELLIPSIS = '…';

// Estimated at 13px, so that server and browser agree.
const charWidth = (c: string) => (c.charCodeAt(0) < 128 ? 7.4 : 12);
export const textWidth = (text: string) => Array.from(text).reduce((sum, c) => sum + charWidth(c), 0);

const fits = (text: string) => textWidth(text) <= TEXT_W;

/** The longest start of `text` that is at most `width` wide. */
function prefix(chars: string[], width: number): string {
  let used = 0;
  let n = 0;
  while (n < chars.length && used + charWidth(chars[n]) <= width) used += charWidth(chars[n++]);
  return chars.slice(0, n).join('');
}

/** A card name on one or two lines: split at a hyphen, shortened in the middle when still too long. */
export function nameLines(name: string): string[] {
  if (fits(name)) return [name];
  // The last hyphen that leaves two fitting lines.
  for (let i = name.lastIndexOf('-'); i > 0; i = name.lastIndexOf('-', i - 1)) {
    const head = name.slice(0, i + 1);
    if (fits(head) && fits(name.slice(i + 1))) return [head, name.slice(i + 1)];
  }
  const full = prefix(Array.from(name), TEXT_W);
  if (fits(name.slice(full.length))) return [full, name.slice(full.length)];
  // Too long for two lines: a first line that ends at a hyphen, if that does not waste half of it.
  const hyphen = full.slice(0, full.lastIndexOf('-') + 1);
  const head = textWidth(hyphen) >= TEXT_W / 2 ? hyphen : full;
  const rest = Array.from(name.slice(head.length)).reverse();
  const tail = Array.from(prefix(rest, TEXT_W - textWidth(ELLIPSIS))).reverse().join('');
  return [head, ELLIPSIS + tail];
}

type Card = Pick<MapCard, 'id' | 'box' | 'name'>;
interface Group { kind: PlacedBox['kind']; name: string | null; cluster: string | null; cards: Card[] }

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** kube-* and the namespace nobody knows are not what an operator looks for first. */
const namespaceRank = (name: string | null) => (name === null ? 2 : name.startsWith('kube-') ? 1 : 0);
const OUTSIDE_ORDER = ['out:AMAZON_S3', 'out:AMAZON_DYNAMODB', 'out:vpc:', 'out:INTER_REGION', 'out:ip', 'out:unclassified'];
const outsideRank = (id: string) => OUTSIDE_ORDER.findIndex((start) => id.startsWith(start));

const boxSize = (cards: number, columns: number, width: number) => {
  const rows = Math.ceil(cards / columns);
  return { w: width, h: TITLE_H + rows * CARD_H + (rows - 1) * ROW_GAP + PAD };
};

export function layoutMap(cards: Card[]): {
  cards: Map<string, Rect>; boxes: PlacedBox[]; width: number; height: number;
} {
  const clusters = new Set(cards.filter((c) => c.box.kind === 'namespace' && c.box.cluster).map((c) => c.box.cluster));
  const split = clusters.size > 1;

  const groups = new Map<string, Group>();
  for (const card of cards) {
    const { kind, name } = card.box;
    const cluster = split ? card.box.cluster : null;
    const key = JSON.stringify([kind, name, cluster]);
    const group = groups.get(key);
    if (group) group.cards.push(card);
    else groups.set(key, { kind, name, cluster, cards: [card] });
  }
  for (const g of groups.values()) {
    g.cards.sort((a, b) => (g.kind === 'outside' ? outsideRank(a.id) - outsideRank(b.id) : 0)
      || byText(a.name, b.name) || byText(a.id, b.id));
  }
  const of = (kind: Group['kind']) => [...groups.values()].filter((g) => g.kind === kind);
  const namespaces = of('namespace').sort((a, b) => namespaceRank(a.name) - namespaceRank(b.name)
    || byText(a.name ?? '', b.name ?? '') || byText(a.cluster ?? '', b.cluster ?? ''));

  const placed = new Map<string, Rect>();
  const boxes: PlacedBox[] = [];
  const place = (g: Group, x: number, y: number, w: number): PlacedBox => {
    // The outside and node areas stay one card wide, else the map would not fit beside the panel.
    const columns = g.kind === 'namespace' && g.cards.length > ONE_COLUMN_MAX ? 2 : 1;
    const box = { kind: g.kind, name: g.name, cluster: g.cluster, x, y, ...boxSize(g.cards.length, columns, w) };
    const gap = columns === 2 ? w - 2 * PAD - 2 * CARD_W : 0;
    g.cards.forEach((card, i) => {
      placed.set(card.id, {
        x: x + PAD + (i % columns) * (CARD_W + gap),
        y: y + TITLE_H + Math.floor(i / columns) * (CARD_H + ROW_GAP),
        w: CARD_W,
        h: CARD_H,
      });
    });
    boxes.push(box);
    return box;
  };
  const right = () => Math.max(0, ...boxes.map((b) => b.x + b.w));
  const nextArea = () => (boxes.length ? right() + AREA_GAP : 0);

  for (const g of of('outside')) place(g, 0, 0, BOX_W);

  // Each namespace box goes into the shortest column of the middle area; a box of two
  // card columns takes two neighbouring columns.
  const inNamespaces = namespaces.reduce((sum, g) => sum + g.cards.length, 0);
  const heights = Array<number>(inNamespaces > TWO_COLUMNS_MAX ? 3 : 2).fill(0);
  const left = nextArea();
  for (const g of namespaces) {
    const span = g.cards.length > ONE_COLUMN_MAX ? 2 : 1;
    const tops = heights.slice(0, heights.length - span + 1).map((_, i) => Math.max(...heights.slice(i, i + span)));
    const column = tops.indexOf(Math.min(...tops));
    const box = place(g, left + column * (BOX_W + COLUMN_GAP), tops[column], span * BOX_W + (span - 1) * COLUMN_GAP);
    heights.fill(box.y + box.h + BOX_GAP, column, column + span);
  }

  const nodesLeft = nextArea();
  for (const g of of('nodes')) place(g, nodesLeft, 0, BOX_W);

  return { cards: placed, boxes, width: right(), height: Math.max(0, ...boxes.map((b) => b.y + b.h)) };
}
