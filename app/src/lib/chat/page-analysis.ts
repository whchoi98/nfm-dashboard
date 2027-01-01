// What the "AI analysis" button of each page asks: the kind of figures and the question.
import type { T } from '../i18n/translate';
import type { ChatHint, FigureKind } from './types';

/** The view of pages that show the last hour without filters. */
export const LAST_HOUR: ChatHint['view'] = { range: '1h', namespace: 'all', category: 'all' };

/** The text of the question is `analyze.q.<topic>`. */
export const PAGE_TOPICS = {
  home: 'attention',
  system: 'collection',
  clusters: 'clusters',
  topology: 'map',
  network: 'traffic',
  flows: 'traffic', flowsPod: 'workload',
  paths: 'latency', pathsEdge: 'workload',
  insightsCost: 'cost', insightsReliability: 'reliability', insightsLatency: 'latency', insightsDependencies: 'traffic',
  insightsDns: 'dns', insightsEfficiency: 'cost', insightsScorecard: 'scorecard', insightsMovers: 'changes',
  workload: 'contributors',
  monitors: 'collection', monitor: 'collection',
  history: 'report',
  alerts: 'attention',
  incidents: 'attention', incident: 'workload', incidentMonitor: 'collection',
  anomalies: 'anomalies', anomaly: 'workload',
  agents: 'agents',
  cost: 'cost',
  reports: 'report',
} as const satisfies Record<string, FigureKind>;
export type PageTopic = keyof typeof PAGE_TOPICS;

/** Pages without a choice of the cluster: one that was chosen on another page does not count there. */
const ALL_CLUSTERS: PageTopic[] = ['system', 'clusters', 'paths', 'pathsEdge', 'workload', 'agents'];

/** What only the page knows. `view`: filters of its own in place of those that the pages share. */
export interface PageContext extends Pick<ChatHint, 'focus' | 'view' | 'report'> {
  /** For the text of the question. */
  params?: Record<string, string>;
}

export function pageQuestion(t: T, topic: PageTopic, { params, focus, view: own, report }: PageContext = {}): { question: string; hint: ChatHint } {
  const view = ALL_CLUSTERS.includes(topic) ? { ...own, cluster: 'all' } : own;
  return {
    question: t(`analyze.q.${topic}`, params),
    hint: { kind: PAGE_TOPICS[topic], deep: true, exact: true, ...(focus ? { focus } : {}), ...(view ? { view } : {}), ...(report ? { report } : {}) },
  };
}
