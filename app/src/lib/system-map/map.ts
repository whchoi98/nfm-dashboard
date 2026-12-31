// Structure of the "System map" drawing as data: state.ts colours it and the SVG component draws
// it as is. It runs in the browser.

export const NODE_IDS = ['browser', 'cloudfront', 'alb', 'app', 'cognito', 'bedrock', 'gateway', 'toolNetwork', 'toolNfm',
  'toolDdb', 'cloudwatch', 'dynamodb', 'athena', 's3', 'firehose', 'transform', 'collector', 'scheduler', 'nfm',
  'nfmAgent', 'dnsLogs', 'decider', 'judge', 'sns'] as const;
export type NodeId = (typeof NODE_IDS)[number];
export type FlowId = 'collect' | 'trace' | 'ask';
export type EdgeId =
  | 'browser-cloudfront' | 'cloudfront-alb' | 'alb-app' | 'browser-cognito' | 'app-bedrock' | 'app-gateway' | 'app-decider'
  | 'gateway-toolNetwork' | 'gateway-toolNfm' | 'gateway-toolDdb' | 'app-cloudwatch' | 'app-dynamodb' | 'app-athena'
  | 'athena-s3' | 'dynamodb-transform' | 'transform-firehose' | 'firehose-s3' | 'scheduler-collector'
  | 'nfmAgent-nfm' | 'nfm-collector' | 'dnsLogs-collector' | 'collector-dynamodb'
  | 'scheduler-judge' | 'dynamodb-judge' | 'judge-sns';

export interface MapNode { id: NodeId; labelKey: string; x: number; y: number; w: number; h: number }
/** points: the polyline from the border of `from` to the border of `to`. */
export interface MapEdge { id: EdgeId; from: NodeId; to: NodeId; points: [number, number][] }
export interface MapStep {
  id: string; labelKey: string; bodyKey: string; nodes: NodeId[]; edges: EdgeId[];
  /** It brings something back: its lines run against the request direction. */
  backwards: boolean;
}
export interface MapFlow { id: FlowId; labelKey: string; steps: MapStep[]; optional: NodeId[] }

export const LABEL_PX = 14;
export const VALUE_PX = 12;
/** Size of the icon drawn before a node label, and the gap between the two. */
export const ICON_PX = 24;
export const ICON_GAP = 6;
export const ICON_SPACE = ICON_PX + ICON_GAP;

/** Upper estimate without a DOM: 1em per Hangul or full-width character, 0.62em for the rest. */
export function textWidth(s: string, px: number): number {
  let em = 0;
  for (const c of s) em += /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7a3\uff00-\uff60]/.test(c) ? 1 : 0.62;
  return em * px;
}

// Sized for a 1440 px page beside the 240 px sidebar, where it is drawn at about 0.96 scale.
export const VIEW_BOX = { width: 1188, height: 496 };

// Columns from left to right: [x, width]. A to C hold the request path and the collection
// sources, D the app and the collector, E the services the app calls, F tools and archive.
const COL = {
  a: [4, 164], b: [184, 164], c: [364, 164], d: [546, 182], e: [758, 190], f: [976, 208],
} as const;
const NODE_H = 56;
const rowY = (row: number) => 4 + row * 72;

const at = (id: NodeId, col: keyof typeof COL, row: number): MapNode =>
  ({ id, labelKey: `system.node.${id}`, x: COL[col][0], y: rowY(row), w: COL[col][1], h: NODE_H });

export const NODES: readonly MapNode[] = [
  at('browser', 'a', 0), at('cloudfront', 'b', 0), at('alb', 'c', 0), at('app', 'd', 0), at('bedrock', 'e', 0),
  at('cognito', 'a', 1), at('gateway', 'e', 1),
  // Wider than its column, to the left, for its name with version and base model.
  { ...at('decider', 'd', 1), x: 424, w: 304 },
  at('toolNetwork', 'f', 0), at('toolNfm', 'f', 1), at('toolDdb', 'f', 2),
  at('cloudwatch', 'e', 2),
  at('nfmAgent', 'a', 3),
  // Wider than its column, to the left, for "Network Flow Monitor".
  { ...at('nfm', 'c', 3), x: 312, w: 216 },
  at('dnsLogs', 'c', 4), at('collector', 'd', 4),
  at('scheduler', 'c', 5),
  // Athena sits above DynamoDB so that the app's calls end above the collector's arrow and nothing crosses.
  at('athena', 'e', 3), at('dynamodb', 'e', 4),
  at('s3', 'f', 3), at('firehose', 'f', 4), at('transform', 'f', 5),
  at('judge', 'd', 6), at('sns', 'e', 6),
];

/** The parts by what they are for, for the introduction below the drawing (`system.role.<id>`). */
export const ROLE_GROUPS: readonly { id: string; labelKey: string; nodes: NodeId[] }[] = Object.entries({
  access: ['browser', 'cloudfront', 'alb', 'cognito', 'app'],
  collect: ['scheduler', 'nfmAgent', 'nfm', 'dnsLogs', 'collector'],
  store: ['dynamodb', 'cloudwatch', 'transform', 'firehose', 's3', 'athena'],
  judge: ['judge', 'sns'],
  ai: ['bedrock', 'decider', 'gateway', 'toolNfm', 'toolDdb', 'toolNetwork'],
} satisfies Record<string, NodeId[]>).map(([id, nodes]) => ({ id, labelKey: `system.roles.${id}`, nodes }));

const edge = (from: NodeId, to: NodeId, ...points: [number, number][]): MapEdge =>
  ({ id: `${from}-${to}` as EdgeId, from, to, points });

const mid = (row: number) => rowY(row) + NODE_H / 2;
/** The vertical line in the D-E gap that the app's calls run down. */
const APP_BUS = 744;
/** The same for the gateway's tools, in the E-F gap. */
const TOOL_BUS = 962;
const appCall = (to: NodeId, y: number): MapEdge =>
  edge('app', to, [728, mid(0)], [APP_BUS, mid(0)], [APP_BUS, y], [758, y]);

export const EDGES: readonly MapEdge[] = [
  edge('browser', 'cloudfront', [168, mid(0)], [184, mid(0)]),
  edge('cloudfront', 'alb', [348, mid(0)], [364, mid(0)]),
  edge('alb', 'app', [528, mid(0)], [546, mid(0)]),
  edge('browser', 'cognito', [86, rowY(0) + NODE_H], [86, rowY(1)]),
  edge('app', 'bedrock', [728, mid(0)], [758, mid(0)]),
  edge('app', 'decider', [640, rowY(0) + NODE_H], [640, rowY(1)]),
  appCall('gateway', mid(1)),
  appCall('cloudwatch', mid(2)),
  // Above the collector's arrow into the same node.
  appCall('dynamodb', mid(4) - 10),
  appCall('athena', mid(3)),
  edge('gateway', 'toolNetwork', [948, mid(1)], [TOOL_BUS, mid(1)], [TOOL_BUS, mid(0)], [976, mid(0)]),
  edge('gateway', 'toolNfm', [948, mid(1)], [976, mid(1)]),
  edge('gateway', 'toolDdb', [948, mid(1)], [TOOL_BUS, mid(1)], [TOOL_BUS, mid(2)], [976, mid(2)]),
  edge('athena', 's3', [948, mid(3)], [976, mid(3)]),
  edge('dynamodb', 'transform', [852, rowY(4) + NODE_H], [852, mid(5)], [976, mid(5)]),
  edge('transform', 'firehose', [1080, rowY(5)], [1080, rowY(4) + NODE_H]),
  edge('firehose', 's3', [1080, rowY(4)], [1080, rowY(3) + NODE_H]),
  edge('scheduler', 'collector', [528, mid(5)], [640, mid(5)], [640, rowY(4) + NODE_H]),
  edge('nfmAgent', 'nfm', [168, mid(3)], [312, mid(3)]),
  edge('nfm', 'collector', [528, mid(3)], [640, mid(3)], [640, rowY(4)]),
  edge('dnsLogs', 'collector', [528, mid(4)], [546, mid(4)]),
  edge('collector', 'dynamodb', [728, mid(4) + 10], [758, mid(4) + 10]),
  edge('scheduler', 'judge', [446, rowY(5) + NODE_H], [446, mid(6)], [546, mid(6)]),
  // Left of the line to the archive, and it turns above the row of the judge.
  edge('dynamodb', 'judge', [800, rowY(4) + NODE_H], [800, mid(5) + 14], [690, mid(5) + 14], [690, rowY(6)]),
  edge('judge', 'sns', [728, mid(6)], [758, mid(6)]),
];

const step = (flow: FlowId, id: string, nodes: NodeId[], edges: EdgeId[], backwards = false): MapStep =>
  ({ id, labelKey: `system.step.${flow}.${id}`, bodyKey: `system.stepBody.${flow}.${id}`, nodes, edges, backwards });
const flow = (id: FlowId, steps: MapStep[], optional: NodeId[] = []): MapFlow =>
  ({ id, labelKey: `system.flow.${id}`, steps, optional });

const REQUEST_NODES: NodeId[] = ['browser', 'cloudfront', 'alb', 'app'];
const REQUEST_EDGES: EdgeId[] = ['browser-cloudfront', 'cloudfront-alb', 'alb-app'];

export const FLOWS: Record<FlowId, MapFlow> = {
  collect: flow('collect', [
    step('collect', 'start', ['scheduler', 'collector'], ['scheduler-collector']),
    step('collect', 'query', ['nfmAgent', 'nfm', 'dnsLogs', 'collector'],
      ['nfmAgent-nfm', 'nfm-collector', 'dnsLogs-collector']),
    step('collect', 'store', ['collector', 'dynamodb'], ['collector-dynamodb']),
    step('collect', 'archive', ['dynamodb', 'transform', 'firehose', 's3'],
      ['dynamodb-transform', 'transform-firehose', 'firehose-s3']),
    step('collect', 'judge', ['scheduler', 'dynamodb', 'judge'], ['scheduler-judge', 'dynamodb-judge']),
    step('collect', 'notify', ['judge', 'sns'], ['judge-sns']),
  ]),
  trace: flow('trace', [
    step('trace', 'connect', REQUEST_NODES, REQUEST_EDGES),
    step('trace', 'cache', ['app'], []),
    step('trace', 'read', ['app', 'dynamodb', 'cloudwatch'], ['app-dynamodb', 'app-cloudwatch']),
    step('trace', 'respond', REQUEST_NODES, REQUEST_EDGES, true),
  ], ['cognito', 'athena']),
  ask: flow('ask', [
    step('ask', 'send', REQUEST_NODES, REQUEST_EDGES),
    step('ask', 'decide', ['app', 'decider'], ['app-decider']),
    step('ask', 'figures', ['app', 'dynamodb', 'cloudwatch'], ['app-dynamodb', 'app-cloudwatch']),
    step('ask', 'prepare', ['app', 'gateway'], ['app-gateway']),
    step('ask', 'think', ['app', 'bedrock'], ['app-bedrock']),
    step('ask', 'tool', ['app', 'gateway', 'toolNetwork', 'toolNfm', 'toolDdb'],
      ['app-gateway', 'gateway-toolNetwork', 'gateway-toolNfm', 'gateway-toolDdb']),
    step('ask', 'answer', ['bedrock', 'app', 'alb', 'cloudfront', 'browser'], ['app-bedrock', ...REQUEST_EDGES], true),
  ]),
};
