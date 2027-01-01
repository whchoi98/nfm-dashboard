'use client';
// The namespace map. layout.ts says where everything is and view.ts what is drawn; reactflow only
// draws, pans and zooms, and moves no card.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactFlow, { ReactFlowProvider, useReactFlow, type Edge, type Node } from 'reactflow';
import 'reactflow/dist/style.css';
import { Minus, Plus } from 'lucide-react';
import { MAP_COLORS } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';
import type { TopologyMap } from '@/lib/topology-map/build';
import { textWidth } from '@/lib/fit-text';
import { hasSeveralClusters, nameLines, type layoutMap, type Rect } from '@/lib/topology-map/layout';
import { linkWidth, type JudgedLink, type MapMetric, type MapStatus } from '@/lib/topology-map/view';
import { boxName, cardName, clusterText, linkSummary, memberText, metricName, metricText, problemText } from './labels';
import { freeSpot, linkPath } from './link-path';
import { MapBoxNode, MapTitleNode, TITLE_AT, type BoxData, type TitleData } from './MapBoxNode';
import MapCardNode, { type CardData } from './MapCardNode';
import MapLinkEdge, { type LinkData } from './MapLinkEdge';
import { firstView, MAX_ZOOM, MIN_ZOOM, reveal } from './viewport';

export type MapLayout = ReturnType<typeof layoutMap>;
export type MapSelection = { kind: 'card' | 'link'; id: string };

interface Props {
  map: TopologyMap;
  layout: MapLayout;
  /** The links to draw; `map` has all of them. */
  links: JudgedLink[];
  statusOf: (cardId: string) => MapStatus;
  metric: MapMetric;
  selected: MapSelection | null;
  /** Cards without traffic in the latest answer. */
  gone: Set<string>;
  onSelect: (selection: MapSelection | null) => void;
  legend?: ReactNode;
}

const NODE_TYPES = { box: MapBoxNode, title: MapTitleNode, card: MapCardNode };
const EDGE_TYPES = { link: MapLinkEdge };
/** Lines lie on the boxes and behind their titles and the cards; dots and values lie on top (MapLinkEdge). */
const LAYER = { box: 0, link: 1, card: 2 };
const RANK: Record<MapStatus, number> = { ok: 0, warn: 1, danger: 2 };
const STILL = { draggable: false, selectable: false, focusable: false, connectable: false };

const smallText = (text: string) => textWidth(text, 12);
const LABEL_H = 18;
/** The dot at the end of a line (MapLinkEdge). */
const DOT = 8;

/** Below this width the page has one column (`lg`). */
const WIDE = 1024;
/** What is above and below the drawing when it fills the window: top bar, legend and gaps. */
const TOP_BAR = 56;
const FOOTER = 45;
const GAP = 16;

/** The room of the drawing: its width, and the heights that viewport.ts asks for. */
function useRoom() {
  const frame = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 830, comfortable: 0, max: 0 });
  useLayoutEffect(() => {
    const el = frame.current!;
    const measure = () => setRoom((last) => {
      const width = el.clientWidth || last.width;
      const wide = window.innerWidth >= WIDE;
      // A phone changes its window height while it scrolls: that must not move the map.
      if (!wide && width === last.width) return last;
      const below = window.innerHeight - (el.getBoundingClientRect().top + window.scrollY);
      const next = {
        width,
        comfortable: below - FOOTER - GAP,
        // On a phone some of the page stays free, or a finger could only move the map.
        max: Math.round(wide ? Math.max(480, window.innerHeight - TOP_BAR - FOOTER - 2 * GAP) : window.innerHeight * 0.6),
      };
      // The place in the page counts once: what opens above the map later must not zoom it.
      return width === last.width && next.max === last.max ? last : next;
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return { frame, room };
}

function MapCanvas({ map, layout, links, statusOf, metric, selected, gone, onSelect, legend }: Props) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const { frame, room } = useRoom();
  const { setViewport, getViewport, zoomIn, zoomOut, fitView, viewportInitialized } = useReactFlow();
  const [hovered, setHovered] = useState<string | null>(null);

  const first = useMemo(() => firstView(layout, room), [layout, room]);
  const moved = useRef(false);
  // The boxes stay the same object while cards only change their ID (use-map-layout.ts).
  const { boxes } = layout;
  const placed = useRef(boxes);
  // Before paint, so that no frame shows the map at another place.
  useLayoutEffect(() => {
    if (!viewportInitialized) return;
    if (placed.current !== boxes) moved.current = false;
    placed.current = boxes;
    if (!moved.current) setViewport(first);
  }, [first, boxes, setViewport, viewportInitialized]);

  const ends = useMemo(() => {
    if (!selected) return null;
    if (selected.kind === 'link') return new Set(selected.id.split('|'));
    const near = links.filter((l) => l.a === selected.id || l.b === selected.id);
    return new Set([selected.id, ...near.flatMap((l) => [l.a, l.b])]);
  }, [selected, links]);

  // A selection from the list can be out of view. For a card its links do not count: with links
  // everywhere they would zoom the map out. The ID of a link is that of its two cards.
  const focus = selected?.id;
  useEffect(() => {
    if (!focus || !viewportInitialized) return;
    const rects = focus.split('|').flatMap((id) => layout.cards.get(id) ?? []);
    if (!rects.length) return;
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    const place: Rect = {
      x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y,
    };
    const view = reveal(getViewport(), { width: room.width, height: first.height }, place);
    if (!view) return;
    moved.current = true;
    setViewport(view);
    // Only a new selection or new places move the view, not a resize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, boxes, viewportInitialized]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      // Another layer (the chat, the quick jump) may have taken this Escape.
      if (e.key === 'Escape' && !e.defaultPrevented) onSelect(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, onSelect]);

  const selectCard = useCallback((id: string) => onSelect({ kind: 'card', id }), [onSelect]);
  const selectLink = useCallback((id: string) => onSelect({ kind: 'link', id }), [onSelect]);

  const cards = useMemo(() => new Map(map.cards.map((c) => [c.id, c])), [map]);
  const several = useMemo(() => hasSeveralClusters(map.cards), [map]);

  const nodes = useMemo(() => {
    const linked = ends ?? new Set(links.flatMap((l) => [l.a, l.b]));
    const boxes = layout.boxes.flatMap((box, i): [Node<BoxData>, Node<TitleData>] => [{
      ...STILL, id: `box-${i}`, type: 'box', zIndex: LAYER.box, position: { x: box.x, y: box.y },
      width: box.w, height: box.h, data: { w: box.w, h: box.h, theme },
    }, {
      ...STILL, id: `title-${i}`, type: 'title', zIndex: LAYER.card, position: { x: box.x + TITLE_AT.x, y: box.y + TITLE_AT.y },
      data: { title: boxName(t, box), cluster: clusterText(t, box, several), w: box.w, theme },
    }]);
    // In the order of the places, which the Tab key follows.
    const buttons = [...layout.cards].flatMap(([id, { x, y, w, h }]): Node<CardData>[] => {
      const card = cards.get(id);
      if (!card) return [];
      const name = cardName(t, card);
      const members = memberText(t, card);
      const value = metricText(t, metric, card.metrics[metric]);
      const status = statusOf(id);
      const facts = gone.has(id)
        ? [t('topology.map.gone')]
        : [members, `${metricName(t, metric)} ${value}`, t(`graph.status.${status}`)];
      return [{
        ...STILL, id, type: 'card', zIndex: LAYER.card, position: { x, y }, width: w, height: h,
        data: {
          id, name, status, theme,
          lines: nameLines(name),
          detail: gone.has(id) ? t('topology.map.gone') : [members, value].filter(Boolean).join(', '),
          label: [name, boxName(t, card.box), clusterText(t, card.box, several), ...facts].filter(Boolean).join(', '),
          active: ends ? ends.has(id) : undefined,
          selected: selected?.kind === 'card' && selected.id === id,
          quiet: !linked.has(id),
          onSelect: selectCard,
        },
      }];
    });
    return [...boxes, ...buttons];
  }, [layout, several, cards, links, ends, gone, metric, selected, statusOf, selectCard, t, theme]);

  const edges = useMemo(() => {
    const max = Math.max(0, ...map.links.map((l) => l.metrics[metric]));
    const activeOf = (l: JudgedLink) => (selected
      ? selected.id === l.id || (selected.kind === 'card' && (l.a === selected.id || l.b === selected.id))
      : undefined);
    const drawn = links.flatMap((link) => {
      const a = layout.cards.get(link.a);
      const b = layout.cards.get(link.b);
      const [from, to] = [cards.get(link.a), cards.get(link.b)];
      if (!a || !b || !from || !to) return [];
      // Right of the nodes there is no room for a curve.
      const path = linkPath(a, b, from.box.kind === 'nodes' ? 'left' : 'right');
      return [{ link, path, active: activeOf(link), title: `${cardName(t, from)}, ${cardName(t, to)}: ${linkSummary(t, link)}` }];
    });

    // Values go where they cover no card, no title and no other value, the worst links first.
    const taken: Rect[] = [
      ...layout.cards.values(),
      ...layout.boxes.map((box) => ({
        x: box.x, y: box.y, w: Math.min(box.w, Math.max(smallText(boxName(t, box)), smallText(clusterText(t, box, several) ?? '')) + 24), h: box.titleH,
      })),
    ];
    for (const { path, active } of drawn) {
      if (active !== false) taken.push(...[path.start, path.end].map(({ x, y }) => ({ x: x - DOT / 2, y: y - DOT / 2, w: DOT, h: DOT })));
    }
    const labels = new Map<string, LinkData['label']>();
    const place = ({ link, path }: (typeof drawn)[number]) => {
      const text = link.status === 'ok' ? metricText(t, metric, link.metrics[metric]) : problemText(t, link);
      const size = { w: smallText(text) + 14, h: LABEL_H };
      // The lines of one card run side by side at first, so their values go to the other ends. A
      // normal one that has no room there is left out: the detail lists all of them.
      const peer = selected?.kind !== 'card' ? null : link.a === selected.id ? 'end' : 'start';
      const spot = (peer && freeSpot(path, taken, size, peer))
        ?? (peer && link.status === 'ok' ? null : freeSpot(path, taken, size));
      if (!spot) return;
      taken.push({ x: spot.x - size.w / 2, y: spot.y - size.h / 2, ...size });
      labels.set(link.id, { ...spot, text });
    };
    drawn
      .filter(({ link, active }) => active !== false && (link.status !== 'ok' || active || link.id === hovered))
      .sort((x, y) => RANK[y.link.status] - RANK[x.link.status]
        || y.link.metrics[metric] - x.link.metrics[metric] || (x.link.id < y.link.id ? -1 : 1))
      .forEach(place);

    return drawn
      // Later ones lie on top: problems over the rest, thin lines over thick ones.
      .sort((x, y) => Number(x.active ?? false) - Number(y.active ?? false)
        || RANK[x.link.status] - RANK[y.link.status] || y.link.metrics[metric] - x.link.metrics[metric])
      .map(({ link, path, active, title }): Edge<LinkData> => ({
        id: link.id, source: link.a, target: link.b, type: 'link', zIndex: LAYER.link, focusable: false,
        data: {
          path, active, title, theme,
          width: linkWidth(link.metrics[metric], max, link.status),
          status: link.status,
          raised: link.id === hovered,
          label: labels.get(link.id) ?? null,
          onSelect: selectLink,
        },
      }));
  }, [map, layout, several, cards, links, metric, selected, hovered, selectLink, t, theme]);

  const zoom = (change: () => void) => () => {
    moved.current = true;
    change();
  };
  const buttonCls = 'flex h-8 items-center justify-center rounded-lg px-2 text-xs font-medium text-secondary hover:bg-black/5 dark:hover:bg-white/10';

  return (
    <div
      role="group"
      aria-label={t('topology.map.label')}
      data-testid="topology-map"
      className="ui-hairline overflow-hidden rounded-card"
      style={{ backgroundColor: MAP_COLORS[theme].map }}
    >
      <div ref={frame} style={{ height: first.height }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          defaultViewport={first}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          // Dragging cannot lose the map.
          translateExtent={[[-300, -300], [layout.width + 300, layout.height + 300]]}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          // The wheel scrolls the page; pinching and Ctrl with the wheel zoom.
          zoomOnScroll={false}
          preventScrolling={false}
          zoomOnDoubleClick={false}
          // reactflow listens on the whole page and would keep the space bar from the buttons.
          panActivationKeyCode={null}
          zoomActivationKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          deleteKeyCode={null}
          disableKeyboardA11y
          onMoveStart={(event) => {
            if (event) moved.current = true;
          }}
          onPaneClick={() => onSelect(null)}
          onEdgeClick={(_, edge) => selectLink(edge.id)}
          onEdgeMouseEnter={(_, edge) => setHovered(edge.id)}
          onEdgeMouseLeave={() => setHovered(null)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-black/10 px-3 py-1.5 dark:border-white/10">
        {legend}
        {/* On a phone the chat button lies over the right end. */}
        <div className="flex items-center max-sm:-ml-2 sm:ml-auto">
          <button type="button" aria-label={t('topology.map.zoomOut')} title={t('topology.map.zoomOut')} onClick={zoom(zoomOut)} className={buttonCls}>
            <Minus size={16} strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" aria-label={t('topology.map.zoomIn')} title={t('topology.map.zoomIn')} onClick={zoom(zoomIn)} className={buttonCls}>
            <Plus size={16} strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" onClick={zoom(() => fitView({ padding: 0.03, maxZoom: 1.25 }))} className={buttonCls}>
            {t('topology.map.fit')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function TopologyMapView(props: Props) {
  return (
    <ReactFlowProvider>
      <MapCanvas {...props} />
    </ReactFlowProvider>
  );
}
