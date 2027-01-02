'use client';

// /incidents: every problem that the judge recorded (ADR-021), with its owner and its notes.
// `?id=` opens one of them; the links in the messages lead there.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import ClusterSelect from '@/components/analytics/ClusterSelect';
import AnalyzeButton from '@/components/chat/AnalyzeButton';
import StatusMark from '@/components/cards/StatusMark';
import PageHeader from '@/components/PageHeader';
import { SortableHeader } from '@/components/SortableHeader';
import { Card, Select } from '@/components/ui/Controls';
import TabList from '@/components/ui/TabList';
import { withQuery } from '@/app/home/links';
import { LensState } from '@/app/insights/tabs/shared';
import { formatInteger, koreanMinute } from '@/lib/format';
import { useClusterChoice } from '@/lib/hooks/useClusterChoice';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { kindsText, targetsText } from '@/lib/incidents/text';
import { INCIDENT_STATES, type IncidentRow, type IncidentState, type JudgeStatus } from '@/lib/incidents/types';
import { inCluster, inPeriod, judgeIsLate, orderRows, PERIOD_DAYS } from '@/lib/incidents/view';
import { usePolling } from '@/lib/use-polling';
import { useSortableRows } from '@/lib/use-sortable';
import IncidentChart from './IncidentChart';
import Handoff from './Handoff';
import IncidentPanel, { StateMark } from './IncidentPanel';

const PATH = '/incidents';
const TABLE_ID = 'incident-list';
const tabId = (id: string) => `incidents-tab-${id}`;
const buttonId = (id: string) => `incident-${id}`;

/** The panel of `?id=`. On its own, because the address is only known in the browser. */
function OpenIncident({ onClose, onWritten }: { onClose: () => void; onWritten: () => void }) {
  const id = useSearchParams().get('id');
  const shown = useRef(id);
  useEffect(() => {
    // Also when the back button closed it.
    if (shown.current && !id) document.getElementById(buttonId(shown.current))?.focus();
    shown.current = id;
  }, [id]);
  return id ? <IncidentPanel key={id} id={id} onClose={onClose} onWritten={onWritten} /> : null;
}

function JudgeNote({ judge }: { judge: JudgeStatus }) {
  const { t } = useLanguage();
  if (judge.cycleTs === null) return null;
  return (
    <p data-testid="incidents-judge" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      {judgeIsLate(judge, Date.now()) ? <StatusMark status="warn" label={t('incidents.judge.late')}
        analysis={{ subject: t('nav.incidents'), evidence: koreanMinute(judge.cycleTs), hint: { kind: 'collection' } }} /> : null}
      <span>
        {[t('incidents.summary.basis', { time: koreanMinute(judge.cycleTs) }), t('incidents.judge.zone'), judge.sending ? null : t('incidents.judge.off')]
          .filter(Boolean).join(' ')}
      </span>
    </p>
  );
}

function Row({ row, onOpen }: { row: IncidentRow; onOpen: (id: string) => void }) {
  const { t, lang } = useLanguage();
  return (
    <tr data-testid="incident-row" onClick={() => onOpen(row.id)} className="cursor-pointer hover:bg-black/5 dark:hover:bg-white/5">
      <td className="py-2 pr-4"><StateMark incident={row} /></td>
      <td className="max-w-80 truncate py-2 pr-4" title={row.targets.map((x) => x.name).join(', ')}>
        {/* The click of the button is the click of the row. */}
        <button id={buttonId(row.id)} type="button" className="max-w-full truncate text-left font-medium underline-offset-2 hover:underline">
          {targetsText(t, row)}
        </button>
      </td>
      <td className="py-2 pr-4">{kindsText(t, row.kinds)}</td>
      <td className="py-2 pr-4 tabular-nums">{koreanMinute(row.start)}</td>
      <td className="py-2 pr-4 tabular-nums">{koreanMinute(row.last)}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{formatInteger(row.restarts, lang)}</td>
      <td className={`py-2 ${row.owner ? '' : 'text-muted'}`}>{row.owner ?? t('incidents.noOwner')}</td>
    </tr>
  );
}

export default function IncidentsPage() {
  const { t } = useLanguage();
  const [state, setState] = useState<IncidentState | 'all'>('all');
  const [days, setDays] = useState(7);
  const [namespace, setNamespace] = useState('');
  const [onlySent, setOnlySent] = useState(false);
  const [search, setSearch] = useState('');
  const [unassigned, setUnassigned] = useState(false);
  const [repeated, setRepeated] = useState(false);
  const query = search.trim().toLowerCase();
  const { cluster, setCluster } = useClusterChoice();
  const url = useMemo(() => `/api/incidents?from=${encodeURIComponent(new Date(Date.now() - days * 86_400_000).toISOString())}`, [days]);
  const { data, error, loading, refresh } = usePolling<{ items: IncidentRow[]; judge: JudgeStatus }>(url);

  const all = useMemo(() => orderRows(data?.items ?? []).filter((row) => inPeriod(row, days, Date.now())), [data, days]);
  const namespaces = useMemo(() => [...new Set([
    ...all.flatMap((row) => row.targets.flatMap((x) => x.namespace ?? [])), ...(namespace ? [namespace] : []),
  ])].sort(), [all, namespace]);
  const everywhere = useMemo(() => all.filter((row) =>
    (!namespace || row.targets.some((x) => x.namespace === namespace))
    && (!onlySent || row.sentAt !== null)
    && (!unassigned || !row.owner)
    && (!repeated || row.restarts > 0 || row.nth > 1)
    && (!query || [row.id, row.owner, ...row.targets.map((x) => x.name)].some((s) => s?.toLowerCase().includes(query)))),
  [all, namespace, onlySent, unassigned, repeated, query]);
  const matching = useMemo(() => everywhere.filter((row) => inCluster(row, cluster)), [everywhere, cluster]);
  const elsewhere = everywhere.length - matching.length;
  const shown = useMemo(() => matching.filter((row) => state === 'all' || row.state === state), [matching, state]);
  const { sorted, sort, onSort } = useSortableRows(shown, [
    { key: 'state', type: 'number', accessor: (r) => INCIDENT_STATES.indexOf(r.state) },
    { key: 'targets', type: 'string', accessor: (r) => targetsText(t, r) },
    { key: 'kinds', type: 'string', accessor: (r) => kindsText(t, r.kinds) },
    { key: 'start', type: 'string', accessor: (r) => r.start },
    { key: 'last', type: 'string', accessor: (r) => r.last },
    { key: 'restarts', type: 'number', accessor: (r) => r.restarts },
    { key: 'owner', type: 'string', accessor: (r) => r.owner },
  ]);

  // An entry of its own in the history, so that the back button closes the panel.
  const pushed = useRef(false);
  const open = useCallback((id: string) => {
    pushed.current = true;
    window.history.pushState(null, '', withQuery(PATH, { id }));
  }, []);
  const close = useCallback(() => {
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, '', PATH);
  }, []);

  const header = (key: string, label: string, align?: 'right') =>
    <SortableHeader label={t(label)} columnKey={key} sort={sort} onSort={onSort} align={align} className="py-2 pr-4" />;
  const count = (id: IncidentState | 'all') => (data ? ` ${matching.filter((row) => id === 'all' || row.state === id).length}` : '');

  return (
    <div data-testid="incidents-page" className="flex flex-col gap-4">
      <PageHeader page="incidents" title={t('nav.incidents')} actions={<>
        {data && !error && data.judge.cycleTs && sorted.length > 0 ? (
          <Handoff rows={sorted} judge={data.judge} scope={[
            t(`incidents.period.${days}`), cluster === 'all' ? t('filter.everyCluster') : cluster,
            namespace || t('filter.everyNamespace'), t(state === 'all' ? 'filter.all' : 'incidents.state.' + state),
            onlySent ? t('incidents.filter.sent') : '', unassigned ? t('handoff.filter.unassigned') : '',
            repeated ? t('handoff.filter.repeated') : '', search.trim(),
          ].filter(Boolean)} />
        ) : null}
        <AnalyzeButton topic="incidents" view={{ namespace: 'all' }} />
      </>} />

      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <TabList label={t('incidents.col.state')} panelId={TABLE_ID} tabId={tabId} selected={state} onSelect={setState}
          items={([...INCIDENT_STATES, 'all'] as const).map((id) => ({ id, label: `${t(id === 'all' ? 'filter.all' : `incidents.state.${id}`)}${count(id)}` }))} />
        <Select label={t('filter.range')} value={String(days)} onChange={(v) => setDays(Number(v))}
          options={PERIOD_DAYS.map((n) => ({ value: String(n), label: t(`incidents.period.${n}`) }))} />
        <ClusterSelect value={cluster} onChange={setCluster} />
        <Select label={t('filter.namespace')} value={namespace} onChange={setNamespace} allLabel={t('filter.all')}
          options={namespaces.map((name) => ({ value: name, label: name }))} />
        <label className="flex min-h-9 items-center gap-2 text-xs font-medium text-muted">
          <input type="checkbox" checked={onlySent} onChange={(e) => setOnlySent(e.target.checked)} className="size-4 accent-ink dark:accent-white" />
          {t('incidents.filter.sent')}
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="ui-outline flex h-10 w-full min-w-0 items-center gap-2 rounded-lg px-3 text-muted focus-within:border-[var(--ui-accent)] sm:w-72">
          <Search size={16} aria-hidden className="shrink-0" />
          <input type="search" aria-label={t('handoff.search')} placeholder={t('handoff.search')}
            className="min-w-0 flex-1 text-sm text-secondary" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        {(['unassigned', 'repeated'] as const).map((key) => {
          const active = key === 'unassigned' ? unassigned : repeated;
          return (
            <button type="button" key={key} aria-pressed={active}
              title={key === 'repeated' ? t('handoff.repeatHint') : undefined}
              onClick={() => key === 'unassigned' ? setUnassigned(!active) : setRepeated(!active)}
              className={`min-h-10 rounded-lg px-3 text-[13px] font-medium ${active ? 'bg-[var(--ui-selected)] text-[var(--ui-accent)] ring-1 ring-[var(--ui-accent)]' : 'ui-outline'}`}>
              {t(`handoff.filter.${key}`)}
            </button>
          );
        })}
        {search || repeated || unassigned ? (
          <button type="button" aria-label={t('handoff.clear')} title={t('handoff.clear')}
            onClick={() => { setSearch(''); setRepeated(false); setUnassigned(false); }}
            className="flex size-10 items-center justify-center rounded-lg text-muted hover:bg-[var(--ui-hover)]">
            <X size={16} aria-hidden />
          </button>
        ) : null}
        {data && !error && data.judge.cycleTs ? <span role="status" className="ml-auto text-xs text-muted">
          {t('handoff.selection', { n: shown.length })}
        </span> : null}
      </div>
      {repeated ? <p className="text-xs text-muted">{t('handoff.repeatHint')}</p> : null}

      {shown.length > 0 ? <IncidentChart rows={shown} days={days} onOpen={open} /> : null}

      <Card>
        <div id={TABLE_ID} role="tabpanel" aria-labelledby={tabId(state)}>
          {error ? (
            <p role="alert" className={data ? 'mb-3 text-sm' : 'flex h-32 items-center justify-center px-4 text-center text-sm text-muted'}>{t('incidents.failed')}</p>
          ) : null}
          {error && !data ? null : (
            <LensState loading={loading && !data} error={null} empty={shown.length === 0}
              emptyLabel={t(data?.judge.cycleTs === null ? 'incidents.notJudged' : all.length === 0 ? 'incidents.none' : 'incidents.noMatch')}>
              <div className="overflow-x-auto">
                <table className="ui-table-dense w-full min-w-max border-collapse whitespace-nowrap">
                  <thead>
                    <tr className="text-left">
                      {header('state', 'incidents.col.state')}
                      {header('targets', 'incidents.row.targets')}
                      {header('kinds', 'incidents.col.kinds')}
                      {header('start', 'incidents.row.start')}
                      {header('last', 'incidents.col.last')}
                      {header('restarts', 'incidents.col.restarts', 'right')}
                      {header('owner', 'incidents.col.owner')}
                    </tr>
                  </thead>
                  <tbody>{sorted.map((row) => <Row key={row.id} row={row} onOpen={open} />)}</tbody>
                </table>
              </div>
            </LensState>
          )}
          {elsewhere > 0 ? (
            <p data-testid="incidents-hidden" className="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-muted">
              {t('incidents.hiddenByCluster', { n: elsewhere })}
              <button type="button" onClick={() => setCluster('all')} className="min-h-9 rounded-lg px-2 font-medium text-secondary underline hover:bg-black/5 dark:hover:bg-white/10">
                {t('incidents.showAllClusters')}
              </button>
            </p>
          ) : null}
          {data ? <JudgeNote judge={data.judge} /> : null}
        </div>
      </Card>

      <Suspense>
        <OpenIncident onClose={close} onWritten={refresh} />
      </Suspense>
    </div>
  );
}
