'use client';
// Beside the map: the connections to check, and what is known about the selected card or link.
import { useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { linkCluster, networkHref, pathsHref } from '@/app/home/links';
import { Card } from '@/components/ui/Controls';
import StatusMark, { type StatusAnalysis } from '@/components/cards/StatusMark';
import { MIN_EVENTS } from '@/lib/analytics/aggregate';
import type { AnalyticsFilters } from '@/lib/analytics/filters';
import { LINK_COLORS } from '@/lib/chart-tokens';
import { askInChat } from '@/lib/chat-launcher';
import { withCluster } from '@/lib/cluster-name';
import { formatBytes, formatCount, formatRate } from '@/lib/format';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { useTheme } from '@/lib/theme/ThemeContext';
import type { DestCategory } from '@/lib/types';
import type { MapCard, MapMetrics } from '@/lib/topology-map/build';
import { hasSeveralClusters } from '@/lib/topology-map/layout';
import { cardTotal, judge, type JudgedLink, type MapMetric, type MapStatus, type MapThresholds } from '@/lib/topology-map/view';
import { boxName, cardName, clusterText, fullName, isOtherVpc, linkSummary, memberKind, metricName, metricText, STATUS_MARK, type T } from './labels';
import type { MapSelection } from './TopologyMapView';

const MAX_ROWS = 20;
const METRICS: MapMetric[] = ['bytes', 'retransmissions', 'timeouts'];
/** Collected for 5 minutes out of 15 (EXTENDED in collector/src/categories.ts). */
const SPARSE_CATEGORIES: DestCategory[] = ['AMAZON_S3', 'AMAZON_DYNAMODB', 'UNCLASSIFIED', 'INTER_REGION'];
const SPARSE_CARDS = ['out:AMAZON_S3', 'out:AMAZON_DYNAMODB', 'out:unclassified', 'out:INTER_REGION'];

const rowCls = 'w-full rounded-lg px-2 text-left hover:bg-black/5 dark:hover:bg-white/10';
const actionCls =
  'inline-flex min-h-9 items-center rounded-lg border border-black/10 px-3 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10';

/** Sign, color and word of a status. In a row of a long list only a screen reader gets the word. */
function Status({ status, short = false, analysis }: { status: MapStatus; short?: boolean; analysis?: StatusAnalysis }) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const mark = STATUS_MARK[status];
  if (!mark) return short ? null : <span className="font-semibold">{t(`graph.status.${status}`)}</span>;
  if (analysis) return <StatusMark status={status} label={mark + ' ' + t(`graph.status.${status}`)} analysis={analysis} />;
  return (
    <span className="shrink-0 font-bold" style={{ color: LINK_COLORS[theme][status] }}>
      {mark}
      {short ? <span className="sr-only">{t(`graph.status.${status}`)}</span> : ` ${t(`graph.status.${status}`)}`}
    </span>
  );
}

export function ProblemList({ problems, cards, selected, onSelect, className }: {
  problems: { links: JudgedLink[]; excluded: number };
  cards: Map<string, MapCard>;
  selected: MapSelection | null;
  onSelect: (selection: MapSelection) => void;
  className?: string;
}) {
  const { t } = useLanguage();
  const nameOf = (id: string) => cardName(t, cards.get(id)!);
  const several = hasSeveralClusters(cards.values());
  const clustersOf = (link: JudgedLink) =>
    [...new Set([link.a, link.b].flatMap((id) => clusterText(t, cards.get(id)!.box, several) ?? []))];
  return (
    <Card title={`${t('topology.map.problems')} ${problems.links.length}`} testId="map-problems" className={className}>
      {problems.links.length ? (
        <ul className="-mx-2 divide-y divide-black/5 dark:divide-white/10">
          {problems.links.map((link) => {
            const pressed = selected?.kind === 'link' && selected.id === link.id;
            return (
              <li key={link.id} className={`relative rounded-lg px-2 py-2 hover:bg-[var(--ui-hover)] ${pressed ? 'bg-[var(--ui-selected)]' : ''}`}>
                <span className="relative z-10">
                  <Status status={link.status} analysis={{
                    subject: [link.a, link.b].map((id) => fullName(t, cards.get(id)!)).join(', '),
                    evidence: [...clustersOf(link), linkSummary(t, link)].join(', '),
                    hint: { kind: 'workload', focus: [link.a, link.b] },
                  }} />
                </span>{' '}
                <button
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => onSelect({ kind: 'link', id: link.id })}
                  className="text-left text-[13px] font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0"
                >
                  {`${nameOf(link.a)}, ${nameOf(link.b)}`}
                </button>
                <span className="mt-1 block text-xs tabular-nums text-muted">{[...clustersOf(link), linkSummary(t, link)].join(', ')}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">{t('topology.map.noProblems')}</p>
      )}
      {problems.excluded > 0 ? (
        <p className="mt-2 text-xs text-muted">{t('topology.map.excluded', { n: problems.excluded, min: MIN_EVENTS })}</p>
      ) : null}
    </Card>
  );
}

/** Traffic of zero next to events means that it was not reported, not that there was none. */
const isUnknown = (m: MapMetrics) => m.bytes === 0 && m.retransmissions + m.timeouts > 0;

function metricFact(t: T, metric: MapMetric, m: MapMetrics): string {
  if (metric === 'bytes') return isUnknown(m) ? t('topology.map.trafficUnknown') : formatBytes(m.bytes);
  const events = metricText(t, metric, m[metric]);
  return m[metric] && m.bytes ? `${events}, ${formatRate(m[metric] / (m.bytes / 1e9))}` : events;
}

/** What the traffic inside a card adds; null without any. */
function insideFact(t: T, m: MapMetrics): string | null {
  const events = (['retransmissions', 'timeouts'] as const).filter((k) => m[k] > 0)
    .map((k) => `${metricName(t, k)} ${metricText(t, k, m[k])}`);
  if (!m.bytes && !events.length) return null;
  return [metricFact(t, 'bytes', m), ...events].join(', ');
}

function Facts({ facts }: { facts: [string, string | null][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
      {facts.map(([term, value]) => (value ? (
        <div key={term} className="contents">
          <dt className="text-muted">{term}</dt>
          <dd className="text-right font-medium tabular-nums [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ) : null))}
    </dl>
  );
}

/** A titled list that says how many rows it leaves out. */
function Rows({ title, total, children }: { title: string; total: number; children: ReactNode[] }) {
  const { t } = useLanguage();
  if (!children.length) return null;
  const name = `${title} ${formatCount(total)}`;
  return (
    <section aria-label={name}>
      <h3 className="mb-1 text-[13px] font-semibold">{name}</h3>
      <ul className="-mx-2 text-xs">{children}</ul>
      {total > children.length ? (
        <p className="mt-1 text-xs text-muted">{t('topology.map.others', { n: formatCount(total - children.length) })}</p>
      ) : null}
    </section>
  );
}

const namespaceOf = (cards: MapCard[]) =>
  cards.find((c) => c.box.kind === 'namespace' && c.box.name)?.box.name ?? undefined;

export function MapDetail({
  selected, cards, links, statusOf, thresholds, metric, gone, filters, sheet, onSelect, onShowMap, className = '',
}: {
  selected: MapSelection;
  /** Every card that a selection can name, those without traffic too. */
  cards: Map<string, MapCard>;
  /** All links of the latest answer, judged. */
  links: JudgedLink[];
  statusOf: (cardId: string) => MapStatus;
  thresholds: MapThresholds;
  metric: MapMetric;
  gone: Set<string>;
  filters: AnalyticsFilters;
  /** From below over the page (narrow screens) instead of beside the map. */
  sheet: boolean;
  onSelect: (selection: MapSelection | null) => void;
  /** Hides the sheet and keeps the selection. */
  onShowMap: () => void;
  className?: string;
}) {
  const { t } = useLanguage();
  const heading = useRef<HTMLHeadingElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const chosenHere = useRef(false);

  // The focus goes back to what opened the detail, unless it is already somewhere else.
  // Before the effect below, which moves it into the sheet.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
    };
  }, [sheet]);
  // A row that was pressed here is gone with the next content: the focus must not be lost with it.
  useEffect(() => {
    if (sheet) closeButton.current?.focus();
    else if (chosenHere.current) heading.current?.focus();
    chosenHere.current = false;
  }, [sheet, selected.kind, selected.id]);

  const go = (selection: MapSelection) => () => {
    chosenHere.current = true;
    onSelect(selection);
  };

  const shown = selected.id.split('|').flatMap((id) => cards.get(id) ?? []);
  const link = selected.kind === 'link' ? links.find((l) => l.id === selected.id) : undefined;
  const card = selected.kind === 'card' ? shown[0] : undefined;
  const name = shown.map((c) => cardName(t, c)).join(', ');
  const isGone = card ? gone.has(card.id) : !link;
  const metrics = card?.metrics ?? link?.metrics;
  const status = card ? statusOf(card.id) : link?.status ?? 'ok';
  const isSparse = card
    ? SPARSE_CARDS.includes(card.id)
    : !!link?.categories.some((c) => SPARSE_CATEGORIES.includes(c));

  const cardLinks = card
    ? links.filter((l) => l.a === card.id || l.b === card.id).sort((x, y) => y.metrics[metric] - x.metrics[metric])
    : [];
  // The links can all be fine while the card is not: the list has nothing then that explains it.
  const total = card && judge(cardTotal(card), thresholds);
  const totalReason = total && total.status !== 'ok' && total.worst && total.perGb !== null
    && !cardLinks.some((l) => l.status === status)
    ? t('topology.map.overTotal', { value: `${metricName(t, total.worst)} ${formatRate(total.perGb)}` })
    : null;

  const facts = isGone ? t('topology.map.gone') : link
      ? linkSummary(t, link)
      : METRICS.map((m) => `${metricName(t, m)} ${metricFact(t, m, card!.metrics)}`).join(', ');
  const several = hasSeveralClusters(cards.values());
  const subject = shown.map((c) => withCluster(fullName(t, c), several ? c.box.cluster : null)).join(', ');
  const ask = () => {
    askInChat(t(`topology.map.question.${selected.kind}`, {
      name: subject, facts,
      period: t(`filter.range.${filters.range}`),
    }), { kind: 'workload', deep: true, focus: shown.map((c) => c.id) });
  };

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="ui-section-title outline-none [overflow-wrap:anywhere]">
            {name}
          </h2>
          {card ? (
            <p className="text-xs [overflow-wrap:anywhere] text-muted">
              {[boxName(t, card.box), card.box.cluster, isOtherVpc(card) ? card.name : null].filter(Boolean).join(', ')}
            </p>
          ) : null}
        </div>
        <button
          ref={closeButton}
          type="button"
          aria-label={t('common.close')}
          onClick={() => onSelect(null)}
          className="-mr-2 -mt-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>

      {link ? (
        <div className="flex flex-col gap-1">
          {shown.map((c) => (
            <button key={c.id} type="button" onClick={go({ kind: 'card', id: c.id })} className={`${actionCls} justify-between gap-2 py-1 text-left`}>
              <span className="[overflow-wrap:anywhere]">{cardName(t, c)}</span>
              <span className="shrink-0 font-normal text-muted">{boxName(t, c.box)}</span>
            </button>
          ))}
        </div>
      ) : null}

      {isGone ? (
        <p className="text-[13px]">{t('topology.map.gone')}</p>
      ) : (
        <>
          <div className="text-[13px]">
            <Status status={status} analysis={{ subject, evidence: facts, hint: { kind: 'workload', focus: shown.map((c) => c.id) } }} />
            {totalReason ? <p className="text-xs text-muted">{totalReason}</p> : null}
          </div>
          <Facts
            facts={[
              ...METRICS.map((m): [string, string] => [metricName(t, m), metricFact(t, m, metrics!)]),
              [t('topology.map.inside'), card ? insideFact(t, card.inside) : null],
              [t('topology.category'), link ? link.categories.map((c) => t(`category.${c}`)).join(', ') : null],
              [t('topology.map.ports'), link ? link.ports.join(', ') : null],
            ]}
          />
          {isSparse ? <p className="text-xs text-muted">{t('topology.map.sparse')}</p> : null}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        {sheet ? (
          <button type="button" onClick={onShowMap} className={actionCls}>{t('topology.map.showMap')}</button>
        ) : null}
        {link ? <Link href={pathsHref(link.topEdge)} className={actionCls}>{t('topology.viewPath')}</Link> : null}
        <Link
          href={networkHref({ namespace: namespaceOf(shown), category: filters.category, range: filters.range, cluster: linkCluster(filters.cluster) })}
          className={actionCls}
        >
          {t('nav.network')}
        </Link>
        <button type="button" onClick={ask} className={actionCls}>{t('topology.map.ask')}</button>
      </div>

      {card ? (
        <>
          <Rows title={t('topology.map.peers')} total={cardLinks.length}>
            {cardLinks.slice(0, MAX_ROWS).map((l) => {
              const peer = cards.get(l.a === card.id ? l.b : l.a)!;
              return (
                <li key={l.id}>
                  <button type="button" onClick={go({ kind: 'link', id: l.id })} className={`${rowCls} flex min-h-7 items-baseline gap-1.5 py-1`}>
                    <Status status={l.status} short />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-medium">{cardName(t, peer)}</span>{' '}
                      <span className="text-muted">{boxName(t, peer.box)}</span>
                    </span>
                    <span className="ml-auto shrink-0 tabular-nums">
                      {metric === 'bytes' ? metricFact(t, 'bytes', l.metrics) : metricText(t, metric, l.metrics[metric])}
                    </span>
                  </button>
                </li>
              );
            })}
          </Rows>
          <Rows title={t(`topology.map.confirmed.${memberKind(card)}`)} total={card.memberCount}>
            {card.members.slice(0, MAX_ROWS).map((m) => (
              <li key={m.name} className="flex min-h-7 items-baseline gap-1.5 px-2 py-1">
                <Status status={judge(m.metrics, thresholds).status} short />
                <span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span>
                <span className="ml-auto shrink-0 tabular-nums">{metricFact(t, 'bytes', m.metrics)}</span>
              </li>
            ))}
          </Rows>
        </>
      ) : null}
    </>
  );

  if (!sheet) {
    return (
      // relative: the words for screen readers are placed absolutely and must scroll with it.
      <section data-testid="map-detail" aria-label={name} className={`ui-card relative flex flex-col gap-3 ${className}`}>
        {body}
      </section>
    );
  }
  return (
    <>
      <div className="fixed inset-0 z-[55] bg-black/20 dark:bg-black/40" onClick={() => onSelect(null)} aria-hidden />
      {/* Below the chat (z-[60]), which a question from here opens. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={name}
        data-testid="map-detail"
        className="fixed inset-x-0 bottom-0 z-[55] flex max-h-[75vh] flex-col gap-3 overflow-y-auto overscroll-contain rounded-t-card bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg dark:bg-ink"
      >
        {body}
      </div>
    </>
  );
}
