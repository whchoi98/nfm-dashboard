'use client';
// The map view of /topology: one read of the window, and everything else decided in the browser.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { cardName } from '@/components/topology/map/labels';
import { MapDetail, ProblemList } from '@/components/topology/map/MapPanel';
import MapToolbar, { MapLegend } from '@/components/topology/map/MapToolbar';
import TopologyMapView, { type MapSelection } from '@/components/topology/map/TopologyMapView';
import { useMapLayout } from '@/components/topology/map/use-map-layout';
import { useWide } from '@/components/topology/map/use-wide';
import { Card } from '@/components/ui/Controls';
import { lensQuery } from '@/lib/analytics/filters';
import { clockTime } from '@/lib/format';
import { useAnalyticsFilters } from '@/lib/hooks/useAnalyticsFilters';
import { useNamespaceOptions } from '@/lib/hooks/useNamespaceOptions';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { MapCard, TopologyMap } from '@/lib/topology-map/build';
import {
  cardStatus, DEFAULT_RATES, linksToDraw, minBytesFor, problemLinks, type MapFilter, type MapMetric,
} from '@/lib/topology-map/view';
import { usePolling } from '@/lib/use-polling';
import { findCard } from './focus-param';

/** A name to look for; `missedIn` is the answer (its url) that does not have it. */
interface Find { query: string; partial: boolean; missedIn: string | null }

const NO_CARDS: MapCard[] = [];
const actionCls =
  'min-h-9 rounded-lg border border-black/10 px-3 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10';

export default function MapView() {
  const { t } = useLanguage();
  const { filters, setFilter, resetFilters, isDefault, ready } = useAnalyticsFilters();
  const namespaces = useNamespaceOptions();
  const url = ready ? `/api/topology/map${lensQuery(filters)}` : null;
  const { data, error, refresh } = usePolling<TopologyMap>(url);
  const { layout, shown, gone, fresh, accept, idNow } = useMapLayout(data, url ?? '');

  const [metric, setMetric] = useState<MapMetric>('bytes');
  const [view, setView] = useState<MapFilter>('main');
  const [rates, setRates] = useState(DEFAULT_RATES);
  const windowSeconds = data?.windowSeconds ?? 3600;
  const thresholds = useMemo(() => ({
    // An emptied field reads 0, which would call every link critical.
    warn: rates.warn > 0 ? rates.warn : DEFAULT_RATES.warn,
    danger: rates.danger > 0 ? rates.danger : DEFAULT_RATES.danger,
    minBytes: minBytesFor(windowSeconds),
  }), [rates, windowSeconds]);

  // Cards without a place can already be selected in the list, cards without traffic on the map.
  const latest = data?.cards ?? NO_CARDS;
  const cards = useMemo(
    () => new Map([...(shown?.cards ?? NO_CARDS), ...latest].map((c) => [c.id, c])), [shown, latest]);
  const problems = useMemo(() => (data ? problemLinks(data, thresholds) : null), [data, thresholds]);
  const allLinks = useMemo(
    () => (data ? linksToDraw(data, { filter: 'all', metric, thresholds, selected: null }) : []), [data, metric, thresholds]);
  const counts = useMemo(() => data && problems && {
    problems: problems.links.length,
    main: linksToDraw(data, { filter: 'main', metric, thresholds, selected: null }).length,
    all: data.links.length,
  }, [data, problems, metric, thresholds]);
  const statusOf = useCallback((id: string) => {
    const card = cards.get(id);
    return card ? cardStatus(card, allLinks, thresholds) : 'ok';
  }, [cards, allLinks, thresholds]);

  const [chosen, setChosen] = useState<MapSelection | null>(null);
  // The ID of a card can change between two answers, and another period may not have the card.
  const selected = useMemo((): MapSelection | null => {
    if (!chosen) return null;
    const ids = chosen.id.split('|').map(idNow);
    return ids.every((id) => cards.has(id)) ? { kind: chosen.kind, id: ids.sort().join('|') } : null;
  }, [chosen, cards, idNow]);
  const links = useMemo(
    () => (shown ? linksToDraw(shown, { filter: view, metric, thresholds, selected }) : []),
    [shown, view, metric, thresholds, selected]);

  const [find, setFind] = useState<Find | null>(null);
  const [sheetHidden, setSheetHidden] = useState(false);
  const select = useCallback((selection: MapSelection | null) => {
    if (selection?.id.split('|').some((id) => fresh.includes(id))) accept();
    setChosen(selection);
    setFind(null);
    setSheetHidden(false);
  }, [fresh, accept]);

  const focusParam = useSearchParams().get('focus');
  useEffect(() => {
    if (focusParam) setFind({ query: focusParam, partial: false, missedIn: null });
  }, [focusParam]);
  // Once per window: a card that a later poll brings must not take the selection by itself.
  useEffect(() => {
    if (!find || !data || !url || find.missedIn === url) return;
    const card = findCard(data, find.query, { partial: find.partial, label: (c) => cardName(t, c) });
    if (card) select({ kind: 'card', id: card.id });
    else setFind({ ...find, missedIn: url });
  }, [find, data, url, select, t]);

  const [readAt, setReadAt] = useState<string | null>(null);
  useEffect(() => {
    if (data) setReadAt(new Date().toISOString());
  }, [data]);

  const wide = useWide();
  const mapRef = useRef<HTMLDivElement>(null);
  const showMap = () => {
    setSheetHidden(true);
    mapRef.current?.scrollIntoView({ block: 'center' });
  };

  const retry = (
    <button type="button" onClick={refresh} className={actionCls}>{t('topology.map.retry')}</button>
  );
  const reset = isDefault ? null : (
    <button type="button" onClick={resetFilters} className={actionCls}>{t('filter.reset')}</button>
  );

  return (
    <div className="flex flex-col gap-4">
      <MapToolbar
        filters={filters}
        setFilter={setFilter}
        onReset={resetFilters}
        isDefault={isDefault}
        namespaces={namespaces}
        metric={metric}
        setMetric={setMetric}
        rates={rates}
        setRates={setRates}
        view={view}
        setView={setView}
        counts={counts}
        fresh={fresh.length}
        onAccept={accept}
        onSearch={(query) => setFind(query ? { query, partial: true, missedIn: null } : null)}
      />

      {data && find && find.missedIn === url ? (
        <div role="status" data-testid="map-not-found" className="flex flex-wrap items-center gap-2 text-[13px]">
          <p className="[overflow-wrap:anywhere]">{t('topology.map.notFound', { query: find.query })}</p>
          {reset}
        </div>
      ) : null}
      {data && error && readAt ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-[13px]">
          <p>{t('topology.map.stale', { time: clockTime(readAt) })}</p>
          {retry}
        </div>
      ) : null}

      {!data || !layout || !shown || !problems ? (
        error ? (
          <Card className="flex flex-col items-start gap-3">
            <p className="text-sm">{t('topology.map.failed')}</p>
            {retry}
          </Card>
        ) : <Placeholder />
      ) : data.cards.length === 0 && gone.size === 0 ? (
        <Card testId="map-empty" className="flex flex-col items-start gap-3">
          <p className="text-sm">{t('topology.map.empty')}</p>
          {reset}
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
          {/* Stays beside the map while the page scrolls, and above the chat button; the list
              gives way to an open detail. */}
          <div className="flex flex-col gap-4 lg:sticky lg:top-[4.5rem] lg:col-start-2 lg:max-h-[calc(100vh-10rem)]">
            <ProblemList
              problems={problems}
              cards={cards}
              selected={selected}
              onSelect={select}
              className={`lg:overflow-y-auto ${selected ? 'lg:max-h-60 lg:shrink-0' : 'lg:min-h-0'}`}
            />
            {selected && (wide || !sheetHidden) ? (
              <MapDetail
                selected={selected}
                cards={cards}
                links={allLinks}
                statusOf={statusOf}
                thresholds={thresholds}
                metric={metric}
                gone={gone}
                filters={filters}
                sheet={!wide}
                onSelect={select}
                onShowMap={showMap}
                className="lg:min-h-0 lg:overflow-y-auto"
              />
            ) : null}
          </div>
          <div ref={mapRef} className="min-w-0 lg:col-start-1 lg:row-start-1">
            <TopologyMapView
              map={shown}
              layout={layout}
              links={links}
              statusOf={statusOf}
              metric={metric}
              selected={selected}
              gone={gone}
              onSelect={select}
              legend={<MapLegend metric={metric} thresholds={thresholds} />}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** Boxes where the map will be, by number of cards. */
const COLUMNS = [[5], [2, 6, 2], [4, 1, 3], [3]];

function Placeholder() {
  const { t } = useLanguage();
  return (
    <div data-testid="map-loading" role="status" aria-label={t('common.loading')} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="ui-hairline grid h-[60vh] grid-cols-2 items-start gap-6 overflow-hidden rounded-card p-3 sm:grid-cols-4">
        {COLUMNS.map((boxes, i) => (
          <div key={i} className="flex flex-col gap-4">
            {boxes.map((n, j) => (
              <div key={j} className="rounded-lg bg-black/[0.04] dark:bg-white/[0.06]" style={{ height: 24 + n * 58 }} />
            ))}
          </div>
        ))}
      </div>
      <div className="hidden h-60 rounded-card bg-black/[0.04] lg:block dark:bg-white/[0.06]" />
    </div>
  );
}
