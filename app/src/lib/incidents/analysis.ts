// The first analysis of a new incident (ADR-021): code collects the figures, the model only explains
// them, as in the chat (ADR-016). Server only.
import { addUsage, noUsage, reportUsage } from '../ai-usage';
import { answerStyle } from '../ai-style';
import { converseOnce } from '../bedrock';
import { formatBytes, formatInteger, formatRate, koreanMinute } from '../format';
import { translator } from '../i18n/translate';
import { HOUR_BUCKETS } from './observe';
import { kindsText } from './text';
import type { FigureConnection, FigureEnd, FigureOthers, FigureTarget, HourSums, Incident, RateKind } from './types';

const t = translator('en');
const n = (value: number) => formatInteger(value, 'en');

/** What the figures say in English, in the words of the Korean pages. */
const PAGE_WORDS = [
  ...['retrans', 'timeout', 'spike', 'missing'].map((kind) => `incidents.kind.${kind}`),
  ...['UNCLASSIFIED', 'INTRA_AZ', 'INTER_AZ', 'INTER_VPC', 'INTER_REGION', 'INTERNET', 'AWS_SERVICE'].map((category) => `category.${category}`),
].map((key) => `${t(key)} = ${translator('ko')(key)}`).join(', ');
const KOREAN = [
  ` 한국어 문장에는 다음 영어 단어를 쓰지 않고 오른쪽의 말을 쓴다: node = 노드, connection = 연결, port = 포트, event = 이벤트, workload = 워크로드, threshold = 기준, network bandwidth = 네트워크 대역폭, connection tracking = 연결 추적, ${PAGE_WORDS}.`,
  ' 이름이나 번호 앞에서도 "노드 <이름>", "포트 <번호>"처럼 쓴다.',
].join('');

const SYSTEM = [
  'You support the people who run the network of Amazon EKS clusters. Their monitoring (AWS Network Flow Monitor) has just found a problem and sends them a message.',
  ' You get the figures of the last hour. Write three to five short sentences for the message, each with one statement: what the figures show about where the problem is, then what to check first.',
  ' Compare the places: events on the connections of one node point to that node, its network bandwidth, connection tracking or ENI; events between two Availability Zones on many nodes point to the path;',
  ' events only at one target point to that workload, for example too few or restarting Pods. Say plainly when the figures do not show a cause.',
  ' Use only the figures you get. Write names and addresses in full. Name no value, time or name that is not in them, do not compute new ones, and do not repeat the value and the threshold of the target, which the message already has.',
  answerStyle('en'), answerStyle('ko'), KOREAN, ' Use neither tables nor lists nor Markdown.',
  ' Answer with the same content in Korean and in English, in exactly this form and nothing else: <ko>Korean text</ko><en>English text</en>',
].join('');

const events = ({ retrans, timeouts }: { retrans: number; timeouts: number }) => `${n(retrans)} retransmissions, ${n(timeouts)} timeouts`;
const hour = (s: HourSums) => `${events(s)}, ${formatBytes(s.bytes)}, events in ${s.buckets} of ${HOUR_BUCKETS} five-minute intervals`;

function targetLine({ name, rates, now, before }: FigureTarget): string {
  const values = (['retrans', 'timeout'] as RateKind[]).flatMap((k) => {
    const rate = rates[k];
    return rate ? [`${t(`incidents.kind.${k}`)} ${formatRate(rate.value)}, threshold ${n(rate.bar)}/GB. `] : [];
  });
  return `- ${name}: ${values.join('')}Last hour: ${hour(now)}. Hour before: ${before ? hour(before) : 'not known'}.`;
}

function endText({ name, pod, node, az, vpc }: FigureEnd): string {
  const at = [pod && `Pod ${pod}`, node && `node ${node}`, az, vpc].filter(Boolean).join(', ');
  return at ? `${name} (${at})` : name;
}

const connectionLine = (c: FigureConnection) =>
  `- ${endText(c.a)} and ${endText(c.b)}${c.port === null ? '' : `, port ${c.port}`}, ${t(`category.${c.category}`)}: ${events(c)}, ${formatBytes(c.bytes)}.`;

const othersLines = (title: string, prefix: string, list: FigureOthers[]) => (list.length ? [`${title}:\n${list.map((o) =>
  `- ${prefix}${o.place}: ${n(o.connections)} connections, ${n(o.withEvents)} of them with ${n(o.events)} events, ${formatBytes(o.bytes)}.`).join('\n')}`] : []);

/** The figures of an incident as text, each value as the dashboard writes it. */
export function figuresPrompt({ kinds, start, nth, clusters, vpcs, figures }: Incident): string {
  const place = [clusters.length ? `Cluster: ${clusters.join(', ')}.` : '', vpcs.length ? `VPC: ${vpcs.join(', ')}.` : ''].filter(Boolean).join(' ');
  return [
    [
      `Problem: ${kindsText(t, kinds)}`,
      `Started ${koreanMinute(start)} in Korean time. ${nth > 1 ? `Number ${nth}` : 'The first'} in the last 7 days for these targets.`,
      ...(place ? [place] : []),
    ].join('\n'),
    `Targets:\n${(figures?.targets ?? []).map(targetLine).join('\n')}`,
    `Connections of these targets with the most events in the last hour:\n${figures?.connections.map(connectionLine).join('\n') || '- none'}`,
    ...othersLines('Other connections of the same nodes in the last hour', 'node ', figures?.nodes ?? []),
    ...othersLines('Other connections in the same AZs in the last hour', '', figures?.azs ?? []),
  ].join('\n\n');
}

/** Null when there is no usable answer: a message goes out without an analysis then. */
export async function analyze(incident: Incident, signal: AbortSignal): Promise<{ ko: string; en: string } | null> {
  if (!incident.figures) return null;
  try {
    const { response, modelId } = await converseOnce({
      system: [{ text: SYSTEM }],
      messages: [{ role: 'user', content: [{ text: figuresPrompt(incident) }] }],
      // No sampling params: Sonnet 5.x rejects them. maxTokens also covers reasoning tokens.
      inferenceConfig: { maxTokens: 4096 },
      additionalModelRequestFields: { output_config: { effort: 'low' } },
    }, signal);
    const sum = noUsage();
    addUsage(sum, response.usage);
    reportUsage('incident', modelId, sum);
    const text = (response.output?.message?.content ?? []).map((b) => ('text' in b && b.text) || '').join('');
    const [, ko, en] = /<ko>([\s\S]*?)<\/ko>\s*<en>([\s\S]*?)<\/en>/.exec(text)?.map((part) => part.trim()) ?? [];
    return ko && en ? { ko, en } : null;
  } catch (error) {
    console.warn(JSON.stringify({ event: 'incident_analysis_failed', incident: incident.id, error: (error as Error).name }));
    return null;
  }
}

/** The numbers of an answer that the figures do not have, for checking answers: names are no numbers. */
export function foreignNumbers(answer: string, prompt: string): string[] {
  const numbers = (text: string) => (text
    .replace(/\d{1,3}(?:\.\d{1,3}){3}/g, ' ').replace(/(?<![\w.-])[A-Za-z][\w.-]*/g, ' ').replace(/\b1\s?GB/g, ' ')
    .match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => x.replace(/,/g, ''));
  const known = new Set(numbers(prompt).map(Number));
  return numbers(answer).filter((x) => !known.has(Number(x)));
}
