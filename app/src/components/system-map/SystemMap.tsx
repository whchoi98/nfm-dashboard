'use client';
// The system map as an SVG. map.ts says where everything is and state.ts what state it is in.
import { useEffect, useRef } from 'react';
import { BrainCircuit, Cpu, Globe, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import { STATUS } from '@/lib/chart-tokens';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import {
  EDGES, FLOWS, ICON_PX, ICON_SPACE, LABEL_PX, NODES, VALUE_PX, VIEW_BOX,
  type FlowId, type MapEdge, type MapNode, type NodeId,
} from '@/lib/system-map/map';
import type { MapView, SegmentState, SegmentView } from '@/lib/system-map/state';
import { STATE_STATUS, stateWord, stepSummary, textOf } from './segment';

/** An AWS service: the name of its file in public/aws-icons. Anything else: an icon of the app's own set. */
const ICONS: Record<NodeId, string | LucideIcon> = {
  browser: Globe, nfmAgent: Cpu, decider: BrainCircuit,
  cloudfront: 'Amazon-CloudFront', alb: 'Elastic-Load-Balancing', app: 'Amazon-Elastic-Kubernetes-Service',
  cognito: 'Amazon-Cognito', bedrock: 'Amazon-Bedrock', gateway: 'Amazon-Bedrock-AgentCore',
  toolNetwork: 'AWS-Lambda', toolNfm: 'AWS-Lambda', toolDdb: 'AWS-Lambda', collector: 'AWS-Lambda', transform: 'AWS-Lambda',
  cloudwatch: 'Amazon-CloudWatch', nfm: 'Amazon-CloudWatch', dnsLogs: 'Amazon-CloudWatch',
  dynamodb: 'Amazon-DynamoDB', athena: 'Amazon-Athena', s3: 'Amazon-Simple-Storage-Service',
  firehose: 'Amazon-Data-Firehose', scheduler: 'Amazon-EventBridge',
  judge: 'AWS-Lambda', sns: 'Amazon-Simple-Notification-Service',
};
const STATUS_ICONS = { warn: TriangleAlert, danger: OctagonAlert };
const BADGE_PX = 18;

const PAD = 10;
const ARROW = 8;

/** A line that ends in an arrowhead at its last point. */
function Arrow({ points, moving }: { points: MapEdge['points']; moving: boolean }) {
  const [x, y] = points[points.length - 1];
  const [fromX, fromY] = points[points.length - 2];
  const dx = Math.sign(x - fromX);
  const dy = Math.sign(y - fromY);
  const base: [number, number] = [x - dx * ARROW, y - dy * ARROW];
  const side = (sign: 1 | -1) => [base[0] + (sign * dy * ARROW) / 2, base[1] + (sign * dx * ARROW) / 2];
  const attr = (list: number[][]) => list.map((p) => p.join(',')).join(' ');
  return (
    <>
      <polyline
        points={attr([...points.slice(0, -1), base])}
        fill="none"
        className={moving ? 'system-line-moving' : undefined}
      />
      <polygon points={attr([[x, y], side(1), side(-1)])} fill="currentColor" stroke="none" />
    </>
  );
}

function Node({ node, view, optional, selected, dimmed }: {
  node: MapNode; view: SegmentView; optional: boolean; selected: boolean; dimmed: boolean;
}) {
  const { t } = useLanguage();
  const { state } = view;
  const status = STATE_STATUS[state];
  const faint = dimmed || state === 'unused';
  const strong = selected || state === 'active';
  const filled = status !== undefined && !faint;
  const Icon = ICONS[node.id];
  const Badge = status && STATUS_ICONS[status];
  const value = textOf(t, view.value)
    ?? (optional ? t('system.optional') : state === 'ok' || state === 'unused' ? null : stateWord(t, state));
  const labelY = value ? node.y + 23 : node.y + node.h / 2 + 5;
  const icon = {
    x: node.x + PAD, y: labelY - 5 - ICON_PX / 2, width: ICON_PX, height: ICON_PX, opacity: faint ? 0.45 : undefined,
  };
  // Without a status color the classes below decide.
  const fill = status && (filled ? STATUS[status] : 'none');
  const stroke = status && !strong ? STATUS[status] : undefined;

  return (
    <g
      data-node={node.id}
      data-state={state}
      data-dimmed={dimmed || undefined}
      // The status colors are pastels in both themes, so what stands on them is ink.
      className={filled ? 'text-ink' : faint ? 'text-muted' : 'text-ink dark:text-white'}
    >
      <rect
        x={node.x} y={node.y} width={node.w} height={node.h} rx={10}
        fill={fill}
        stroke={stroke}
        strokeWidth={strong ? 2.5 : status ? 2 : 1}
        strokeDasharray={state === 'unknown' ? '5 4' : undefined}
        className={[
          fill ? '' : faint ? 'fill-transparent' : 'fill-white dark:fill-white/5',
          strong ? 'stroke-ink dark:stroke-white'
          : stroke ? ''
          : state === 'unknown' ? 'stroke-ink/50 dark:stroke-white/50'
          : faint ? 'stroke-ink/15 dark:stroke-white/20'
          : 'stroke-ink/30 dark:stroke-white/40',
        ].join(' ')}
      />
      {typeof Icon === 'string'
        ? <image href={`/aws-icons/${Icon}.svg`} {...icon} aria-hidden />
        : <Icon {...icon} strokeWidth={1.5} aria-hidden />}
      {/* On the corner that no label and no line reaches. Twice, because a fill can cover the mark inside. */}
      {status && Badge ? [STATUS[status], 'none'].map((badgeFill) => (
        <Badge
          key={badgeFill} x={node.x + node.w - BADGE_PX + 3} y={node.y - 3} width={BADGE_PX} height={BADGE_PX}
          fill={badgeFill} strokeWidth={2} opacity={faint ? 0.5 : undefined} className="text-ink" aria-hidden
        />
      )) : null}
      <text
        x={node.x + PAD + ICON_SPACE} y={labelY} fontSize={LABEL_PX} fontWeight={strong ? 600 : 500} fill="currentColor"
      >
        {t(node.labelKey)}
      </text>
      {value ? (
        <text x={node.x + PAD} y={node.y + 46} fontSize={VALUE_PX} fill="currentColor" className="tabular-nums">
          {value}
        </text>
      ) : null}
    </g>
  );
}

/** `step`: the step to bring out by dimming the rest; null shows the whole flow alike. */
export function SystemMap({ flow, view, step }: { flow: FlowId; view: MapView; step: string | null }) {
  const { t } = useLanguage();
  const { labelKey, steps, optional } = FLOWS[flow];
  const selected = steps.find((s) => s.id === step);
  const active = steps.find((s) => view.steps[s.id].state === 'active');

  // Where the drawing is wider than its box, bring the step into view, from its first value on.
  const box = useRef<HTMLDivElement>(null);
  const shown = selected ?? active ?? steps[0];
  const parts = NODES.filter((n) => shown.nodes.includes(n.id));
  const valued = parts.filter((n) => view.nodes[n.id].value !== null);
  const left = Math.min(...(valued.length ? valued : parts).map((n) => n.x));
  useEffect(() => {
    if (box.current) box.current.scrollLeft = (left / VIEW_BOX.width) * box.current.scrollWidth - 8;
  }, [shown, left]);

  const edges = EDGES.map((edge) => {
    const state: SegmentState = view.edges[edge.id];
    const inStep = selected?.edges.includes(edge.id) ?? false;
    const mover = inStep ? selected : state === 'active' ? active : undefined;
    return {
      edge, state, mover,
      faint: !mover && (state === 'unused' || selected !== undefined),
      points: mover?.backwards ? [...edge.points].reverse() : edge.points,
    };
  });
  const lines = (list: typeof edges) => list.map(({ edge, state, mover, points }) => (
    <g
      key={edge.id}
      data-edge={edge.id}
      data-moving={mover ? true : undefined}
      stroke="currentColor"
      strokeDasharray={!mover && state === 'unknown' ? '5 4' : undefined}
      // On its STATUS color, a pastel in both themes.
      className={STATE_STATUS[state] ? 'text-ink' : undefined}
    >
      <Arrow points={points} moving={mover !== undefined} />
    </g>
  ));

  // Drawn at 0.92 to 1.2 times its size on a desktop, so that values have 11 px or more. In a
  // narrower box, and at its full size below `lg`, it scrolls.
  return (
    <div ref={box} role="group" aria-label={t('system.map.box')} tabIndex={0} className="overflow-x-auto">
      <svg
        role="img"
        aria-label={t('system.map.summary', {
          flow: t(labelKey),
          steps: steps.map((s) => `${t(s.labelKey)}: ${stepSummary(t, view.steps[s.id])}`).join('; '),
        })}
        viewBox={`0 0 ${VIEW_BOX.width} ${VIEW_BOX.height}`}
        className="mx-auto block h-auto w-full min-w-[1188px] max-w-[1426px] text-ink lg:min-w-[1090px] dark:text-white"
      >
        {edges.map(({ edge, state, faint }) => {
          const status = STATE_STATUS[state];
          return status ? (
            <polyline
              key={edge.id} points={edge.points.join(' ')}
              fill="none" stroke={STATUS[status]} strokeWidth={8} opacity={faint ? 0.5 : 1}
            />
          ) : null;
        })}
        {/* Lines that share a stretch are drawn over each other: the opacity belongs to the group. */}
        <g strokeWidth={1.5} opacity={0.25}>{lines(edges.filter((e) => e.faint))}</g>
        <g strokeWidth={1.5} opacity={0.6}>{lines(edges.filter((e) => !e.faint && !e.mover))}</g>
        <g strokeWidth={2.5}>{lines(edges.filter((e) => e.mover))}</g>
        {NODES.map((node) => (
          <Node
            key={node.id}
            node={node}
            view={view.nodes[node.id]}
            optional={optional.includes(node.id)}
            selected={selected?.nodes.includes(node.id) ?? false}
            dimmed={selected !== undefined && !selected.nodes.includes(node.id)}
          />
        ))}
      </svg>
    </div>
  );
}
